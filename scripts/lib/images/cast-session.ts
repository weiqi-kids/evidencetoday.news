/**
 * cast-session.ts —— 一篇文章一張卡司表：同一篇裡同一個角色，每張圖都是同一張臉。
 *
 * 為什麼存在（2026-11-17 站主：「同一個場景、同一篇文章裡面，他的臉不要換人。
 * 不能上面是這個場景，轉個頭到下一張圖就換了一張臉」）：
 * 舊做法是每張圖各自選角、各自照文字描述生圖。就算兩張圖選到同一位文字角色，
 * 生圖模型照文字畫兩次也是兩張不同的臉；並行展開時兩張圖還可能各挑一個人演同一個角色。
 *
 * 做法：
 * 1. **選角排隊**：同一篇的擬真照展開（寫手挑角色那一步）一次只跑一張，後面的寫手看得到
 *    前面已經出場的角色（roster），被要求沿用。
 * 2. **參考臉**：每個出場角色都要有一張參考照，生圖時附上去。
 *    - 圖庫臉角色：參考照就是圖庫那張（face-library.ts，選到才下載）。
 *    - 文字角色：本篇第一張有他的圖生出來後，那張就是他的參考照；後面的圖等它生完再生
 *      （ticket.refs() 會等），不會兩張同時各畫各的。
 * 3. **落地**：卡司表與參考照存在該篇 writer/cast/（articles/ 不進版控），補圖、
 *    定點重生、待補圖佇列重做都讀同一份，不會換臉。整篇重新填圖時才清掉重來。
 *
 * 不會互等卡死：一張圖只會等「比它早選角的圖」所引入的角色，而早選角的圖只會等更早的，
 * 等待關係永遠指向更早，沒有環。先引入角色的那張圖生圖失敗時，等它的圖拿到 null，
 * 照樣生圖，並由第一個生成成功的圖補上參考照。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { castById, CUSTOM_PREFIX, type CastMember } from './casting.js';
import { ensureFaceImage } from './face-library.js';

/** 生圖時附上的一張參考照 */
export interface RefImage {
  castId: string;
  /** 本機檔案（絕對路徑） */
  path: string;
  /** 這位角色的外貌描述（讓生圖模型知道附圖對應畫面裡的哪個人） */
  look: string;
}

/** 單張圖最多附幾張參考臉（畫面裡人多時只鎖主要的幾位） */
export const MAX_REFS_PER_IMAGE = 3;

/** 卡司表的一位角色。自訂角色（new-…）名單上沒有，要連同長相一起存 */
interface StoredMember { id: string; ref?: string; label?: string; look?: string }
interface StoredCast { members: StoredMember[] }

interface Pending { promise: Promise<string | null>; owner: object; resolve: (p: string | null) => void }

/**
 * 一張圖的選角結果。生圖前 `await refs()` 拿參考照、生圖後 `provide(buffer)` 交出成品，
 * 最後一定要 `done()`（放在 finally）——沒交出成品的角色會放行等它的圖。
 */
export interface CastTicket {
  /** 這張圖用到的角色 id（已過濾成名單上認得的） */
  cast: string[];
  refs(): Promise<RefImage[]>;
  provide(buffer: Buffer): Promise<void>;
  done(): void;
}

export class ArticleCast {
  private members = new Map<string, StoredMember>();
  private order: string[] = [];
  private pending = new Map<string, Pending>();
  private chain: Promise<unknown> = Promise.resolve();
  /** 每一格（以圖片編號為鍵）上一次選的角色：重生時告訴寫手沿用 */
  private slotCast = new Map<string, string[]>();
  /** 參考照取得失敗等非致命問題，給呼叫端收進 errors */
  readonly warnings: string[] = [];

  private constructor(readonly dir: string) {}

  /** 開啟某篇的卡司表；reset＝整篇重新填圖，清掉舊卡司重來 */
  static async open(dir: string, opts: { reset?: boolean } = {}): Promise<ArticleCast> {
    const c = new ArticleCast(dir);
    if (opts.reset) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      return c;
    }
    try {
      const raw = JSON.parse(await fs.readFile(path.join(dir, 'cast.json'), 'utf-8')) as StoredCast;
      for (const m of raw.members ?? []) {
        const custom = m?.id?.startsWith(CUSTOM_PREFIX) && m.look ? { label: m.label ?? m.id, look: m.look } : undefined;
        if (!m?.id || (!castById(m.id) && !custom)) continue;
        const ref = m.ref && await fs.access(path.join(dir, m.ref)).then(() => m.ref, () => undefined);
        c.members.set(m.id, { id: m.id, ref, ...custom });
        c.order.push(m.id);
      }
    } catch { /* 沒有卡司表＝這篇還沒有人物出場 */ }
    return c;
  }

  /** 名單角色或本篇自訂角色 */
  member(id: string): CastMember | undefined {
    const known = castById(id);
    if (known) return known;
    const m = this.members.get(id);
    return m?.look ? { id, label: m.label ?? id, look: m.look } : undefined;
  }

  /** 本篇已出場的角色（依出場順序） */
  roster(): CastMember[] {
    return this.order.map(id => this.member(id)).filter((c): c is CastMember => !!c);
  }

  previousFor(slot?: string): string[] | undefined {
    return slot ? this.slotCast.get(slot) : undefined;
  }

  /** 選角排隊：同一篇的寫手一次只跑一個，後面的看得到前面選了誰 */
  decide<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  /**
   * 登記這張圖選了哪些角色，回傳 ticket。**必須在 decide() 裡呼叫**，
   * 才能保證「誰先引入角色」的順序跟選角順序一致。
   */
  claim(ids: string[], slot?: string, custom: CastMember[] = []): CastTicket {
    const owner = {};
    // 自訂角色：本篇還沒有同 id 的才收（已出場的以第一次的長相為準）
    const defs = new Map(custom.map(c => [c.id, c]));
    const resolveMember = (id: string) => this.member(id) ?? defs.get(id);
    const cast = [...new Set(ids)].filter(id => resolveMember(id)).slice(0, MAX_REFS_PER_IMAGE);
    if (slot && cast.length) this.slotCast.set(slot, cast);
    const owned = new Set<string>();

    for (const id of cast) {
      if (this.members.has(id)) continue;
      const member = resolveMember(id)!;
      this.members.set(id, castById(id) ? { id } : { id, label: member.label, look: member.look });
      this.order.push(id);
      let resolve!: (p: string | null) => void;
      const promise = new Promise<string | null>(r => { resolve = r; });
      this.pending.set(id, { promise, owner, resolve });
      if (member.faceRef) {
        // 圖庫臉：參考照就是圖庫那張，下載完就放行（不必等誰生圖）
        const faceId = member.faceRef;
        void this.adoptLibraryFace(id, faceId).then(resolve, e => {
          this.warnings.push(`圖庫臉 ${faceId} 取得失敗，該角色這次不附參考照：${e instanceof Error ? e.message : String(e)}`);
          this.pending.delete(id);
          resolve(null);
        });
      } else {
        owned.add(id);
      }
    }
    if (cast.length) void this.save();

    const self = this;
    let finished = false;
    return {
      cast,
      async refs() {
        const out: RefImage[] = [];
        for (const id of cast) {
          if (owned.has(id)) continue; // 自己就是第一張，沒有參考照可附
          const m = self.members.get(id);
          let rel = m?.ref;
          if (!rel) {
            const p = self.pending.get(id);
            if (p && !owned.has(id)) await p.promise; // 別人引入的文字角色、或圖庫臉下載中
            rel = self.members.get(id)?.ref;
          }
          if (rel) out.push({ castId: id, path: path.join(self.dir, rel), look: self.member(id)!.look });
        }
        return out;
      },
      async provide(buffer: Buffer) {
        // 自己引入的文字角色、以及先前生圖失敗而仍缺參考照的角色：用這張當參考照
        for (const id of cast) {
          const m = self.members.get(id);
          if (!m || m.ref) continue;
          const p = self.pending.get(id);
          if (p && p.owner !== owner) continue; // 別人負責，等他交
          try {
            m.ref = await self.writeRef(id, buffer);
          } catch (e) {
            self.warnings.push(`角色 ${id} 參考照寫入失敗：${e instanceof Error ? e.message : String(e)}`);
          }
          if (p) { self.pending.delete(id); p.resolve(m.ref ?? null); }
        }
        await self.save();
      },
      done() {
        if (finished) return;
        finished = true;
        for (const id of owned) {
          const p = self.pending.get(id);
          if (p && p.owner === owner) { self.pending.delete(id); p.resolve(null); }
        }
      },
    };
  }

  private async adoptLibraryFace(id: string, faceId: string): Promise<string> {
    const src = await ensureFaceImage(faceId);
    const rel = `${id}.jpg`;
    await fs.mkdir(this.dir, { recursive: true });
    await fs.copyFile(src, path.join(this.dir, rel));
    const m = this.members.get(id);
    if (m) m.ref = rel;
    this.pending.delete(id);
    await this.save();
    return rel;
  }

  private async writeRef(id: string, buffer: Buffer): Promise<string> {
    const rel = `${id}.jpg`;
    await fs.mkdir(this.dir, { recursive: true });
    const jpg = await sharp(buffer).resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 90 }).toBuffer();
    await fs.writeFile(path.join(this.dir, rel), jpg);
    return rel;
  }

  private saving: Promise<void> = Promise.resolve();
  /** 存卡司表（同一進程內排隊寫，不會互相蓋掉） */
  save(): Promise<void> {
    const data: StoredCast = { members: this.order.map(id => this.members.get(id)!).filter(Boolean) };
    this.saving = this.saving.then(async () => {
      await fs.mkdir(this.dir, { recursive: true });
      const file = path.join(this.dir, 'cast.json');
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(data, null, 2) + '\n');
      await fs.rename(tmp, file);
    }).catch(e => { this.warnings.push(`卡司表寫入失敗：${e instanceof Error ? e.message : String(e)}`); });
    return this.saving;
  }
}

/** 某篇文章卡司表的位置：writer/cast/（跟 content.md 同層） */
export function castDirFor(contentMdPath: string): string {
  return path.join(path.dirname(contentMdPath), 'cast');
}
