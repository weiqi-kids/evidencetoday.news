/** usage.ts —— 生圖記帳型別（照 agent.writer）。 */
export interface ImageGenUsage {
  model: string;
  quality: string;
  size: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  duration_s: number;
}
