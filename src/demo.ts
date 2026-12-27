import { tokenizerData } from './tokenizer.js';
import { accounts, type Gateway, type Target } from './gateway.js';

// Isolated synthetic fixtures, never reaches the host. No live data is reused.
export class Demo implements Gateway {
  constructor(private secret: Buffer) {}
  private changed = false;
  async enable(a: Target['account'], key: string) {
    if (a.pin !== 'lab/Iris' || key !== 'demo') throw Error('admin_required');
    this.changed = true;
  }
  async catalog() {
    return accounts(
      ['Atlas', 'Cedar', 'Delta', 'Iris', 'Moss'].map((id, i) => ({
        id,
        provider: i < 3 ? 'demo' : 'lab',
        kind: i === 4 ? 'key' : 'account',
        label: id,
        pin: (i < 3 ? 'demo/' : 'lab/') + id,
        on: i !== 3 || this.changed,
        models: ['reasoner', 'mini', 'gpt-6.3-astra', 'gpt-5.6-luna', 'gpt-6.1-sol', 'gpt-6-astra'].map(
          (m) => ({
            id: (i < 3 ? 'demo/' : 'lab/') + m,
            reasoning_levels: ['low', 'high'],
          }),
        ),
      })),
      this.secret,
    );
  }
  async ask(t: Target, prompt: string, limit: number, signal: AbortSignal) {
    const id = t.account.pin.split('/').at(-1)!;
    await new Promise((r) => setTimeout(r, 230));
    const status = signal.aborted
      ? 'cancelled'
      : id === 'Delta'
        ? 'wrong_account'
        : id === 'Moss'
          ? 'limited'
          : 'verified';
    const bank = tokenizerData();
    const index = bank.probes.findIndex((p) => bank.wrapper.prefix + p.text + bank.wrapper.suffix === prompt);
    const inputTokens = 22 + (index < 0 ? 0 : bank.classes.find((c) => c.id === 'o200k')!.counts[index]);
    const synthetic = Array.from({ length: 332 }, (_, i) => (i % 2 ? 310 - (i % 45) : 19 + (i % 36))).join(
      ',',
    );
    return {
      evidence: {
        inputTokens,
        status,
        model: t.model.id,
        tries: 1,
        http: id === 'Moss' ? 429 : 200,
        ms: 230,
        effort: t.effort,
      },
      text:
        status === 'verified'
          ? limit === 4096
            ? synthetic
            : limit === 512
              ? '187'
              : id === 'Cedar'
                ? '42'
                : '示例输出'
          : undefined,
    };
  }
}
