/** Price per million tokens in USD micros per token (input, output). Update when provider prices change. */
const PRICES: Record<string, [number, number]> = {
  'claude-haiku-5-5': [0.1, 0.5], 'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20],
};
export const costMicros = (model: string, input: number, output: number) => {
  const [i, o] = PRICES[model] ?? PRICES['claude-opus-5-5']!;
  return Math.ceil(input * i + output * o);
};

