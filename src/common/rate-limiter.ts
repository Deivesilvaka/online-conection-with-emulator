/**
 * Rate limiter de janela deslizante em memória. Suficiente para uma única
 * instância; se o serviço escalar horizontalmente, mover para um store
 * compartilhado (ex.: Redis) para o limite valer entre instâncias.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  consume(key: string): boolean {
    const now = Date.now();
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);

    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }

    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  release(key: string): void {
    this.hits.delete(key);
  }
}
