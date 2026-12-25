export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
}

export interface AscentAppContext {
  [key: string]: unknown;
  sessionId: string;
  pilgrimId: string;
  initialBalanceMicroXi: number;
  apiBaseUrl: string;
}

export interface FederatedMicroApp<TContext extends Record<string, unknown>> {
  mount(container: HTMLElement, context: TContext, bounds?: WindowBounds): Promise<void> | void;
  unmount(container: HTMLElement): Promise<void> | void;
  update?(
    contextPatch: Partial<TContext>,
    boundsPatch?: Partial<WindowBounds>
  ): Promise<void> | void;
}

/**
 * Shadow DOM federated entrypoint for mounting Sisyphus's Ascent inside external workspaces.
 */
class SisyphusAscentFederatedApp implements FederatedMicroApp<AscentAppContext> {
  private _shadowRoot: ShadowRoot | null = null;
  private _container: HTMLElement | null = null;
  private _context: AscentAppContext | null = null;
  private _altitudeMm = 0;
  private _balanceMicroXi = 0;
  private _phase = 'IDLE';
  private _pushCount = 0;
  private _isPushing = false;
  private _recurrenceTimer: ReturnType<typeof setTimeout> | null = null;

  public async mount(
    container: HTMLElement,
    context: AscentAppContext,
    bounds?: WindowBounds
  ): Promise<void> {
    this._container = container;
    this._context = context;
    this._balanceMicroXi = context.initialBalanceMicroXi;

    this._shadowRoot = container.attachShadow({ mode: 'open' });
    this.renderInitialStructure();
    this.applyBounds(bounds);
    this.bindEvents();
  }

  public async unmount(): Promise<void> {
    if (this._recurrenceTimer !== null) {
      clearTimeout(this._recurrenceTimer);
      this._recurrenceTimer = null;
    }
    if (this._shadowRoot) {
      this._shadowRoot.innerHTML = '';
    }
    this._container = null;
    this._shadowRoot = null;
    this._context = null;
  }

  public update(
    contextPatch: Partial<AscentAppContext>,
    boundsPatch?: Partial<WindowBounds>
  ): void {
    if (this._context && contextPatch) {
      this._context = { ...this._context, ...contextPatch };
      if (contextPatch.initialBalanceMicroXi !== undefined) {
        this._balanceMicroXi = contextPatch.initialBalanceMicroXi;
      }
    }
    if (boundsPatch) {
      this.applyBounds(boundsPatch);
    }
    this.refreshView();
  }

  private applyBounds(bounds?: Partial<WindowBounds>): void {
    if (!this._container || !bounds) return;
    if (bounds.width !== undefined) this._container.style.width = `${bounds.width}px`;
    if (bounds.height !== undefined) this._container.style.height = `${bounds.height}px`;
    if (bounds.x !== undefined) this._container.style.left = `${bounds.x}px`;
    if (bounds.y !== undefined) this._container.style.top = `${bounds.y}px`;
    if (bounds.zIndex !== undefined) this._container.style.zIndex = `${bounds.zIndex}`;
  }

  private renderInitialStructure(): void {
    if (!this._shadowRoot) return;

    const style = document.createElement('style');
    style.textContent = `
      :host {
        display: block;
        box-sizing: border-box;
        width: 100%;
        height: 100%;
        font-family: 'Lexend Deca', system-ui, sans-serif;
        color: #f1f5f9;
        user-select: none;
      }
      .folly-panel {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        width: 100%;
        height: 100%;
        background: rgba(15, 23, 42, 0.92);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 14px;
        padding: 20px;
        box-sizing: border-box;
      }
      .panel-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        padding-bottom: 12px;
      }
      .title {
        font-family: 'Comfortaa', system-ui, sans-serif;
        font-size: 1.1rem;
        font-weight: 600;
        color: #f8fafc;
      }
      .phase-text {
        font-size: 0.8rem;
        color: #fbbf24;
      }
      .mountain-viewport {
        position: relative;
        flex: 1;
        margin: 16px 0;
        background: linear-gradient(180deg, #171d2a 0%, #0f131c 100%);
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.06);
        overflow: hidden;
      }
      .slope-line {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        stroke: rgba(245, 158, 11, 0.35);
        stroke-width: 2;
      }
      .boulder-marker {
        position: absolute;
        width: 24px;
        height: 24px;
        background: radial-gradient(circle, #cbd5e1 20%, #475569 80%);
        border: 2px solid #fbbf24;
        border-radius: 50%;
        transform: translate(-50%, 50%);
        transition: left 0.4s cubic-bezier(0.2, 0.8, 0.2, 1), bottom 0.4s cubic-bezier(0.2, 0.8, 0.2, 1);
      }
      .metrics-row {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 8px;
        margin-bottom: 16px;
      }
      .metric-cell {
        background: rgba(0, 0, 0, 0.28);
        border: 1px solid rgba(255, 255, 255, 0.06);
        padding: 8px;
        border-radius: 8px;
        text-align: center;
      }
      .metric-label {
        font-size: 0.7rem;
        color: #94a3b8;
      }
      .metric-val {
        font-size: 0.95rem;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
      }
      .controls {
        display: flex;
        gap: 12px;
      }
      .tribute-input {
        width: 96px;
        background: rgba(0, 0, 0, 0.45);
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 8px;
        color: #fff;
        padding: 8px 10px;
        font-size: 0.9rem;
        text-align: right;
      }
      .push-button {
        flex: 1;
        background: #d97706;
        border: none;
        border-radius: 8px;
        color: #0f172a;
        font-weight: 600;
        font-size: 0.9rem;
        cursor: pointer;
        padding: 10px 16px;
      }
      .push-button:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
    `;

    const root = document.createElement('div');
    root.className = 'folly-panel';
    root.innerHTML = `
      <div class="panel-header">
        <div class="title">Sisyphus's Ascent</div>
        <div class="phase-text" id="phase-text">Idle</div>
      </div>
      <div class="mountain-viewport">
        <svg class="slope-line" preserveAspectRatio="none" viewBox="0 0 100 100">
          <line x1="0" y1="100" x2="100" y2="0" />
        </svg>
        <div class="boulder-marker" id="boulder"></div>
      </div>
      <div class="metrics-row">
        <div class="metric-cell">
          <div class="metric-label">Altitude</div>
          <div class="metric-val" id="altitude-val">0.00 m</div>
        </div>
        <div class="metric-cell">
          <div class="metric-label">Balance (\u039E)</div>
          <div class="metric-val" id="balance-val">0.00</div>
        </div>
        <div class="metric-cell">
          <div class="metric-label">Pushes</div>
          <div class="metric-val" id="pushes-val">0</div>
        </div>
      </div>
      <div class="controls">
        <input type="number" id="tribute-input" class="tribute-input" value="1.0" min="0.1" step="0.5" />
        <button id="push-btn" class="push-button">Push Boulder</button>
      </div>
    `;

    this._shadowRoot.appendChild(style);
    this._shadowRoot.appendChild(root);
    this.refreshView();
  }

  private bindEvents(): void {
    if (!this._shadowRoot) return;
    const pushBtn = this._shadowRoot.getElementById('push-btn') as HTMLButtonElement | null;
    pushBtn?.addEventListener('click', () => {
      void this.handlePushClick();
    });
  }

  private async handlePushClick(): Promise<void> {
    if (this._isPushing || !this._context || !this._shadowRoot) return;

    const tributeInput = this._shadowRoot.getElementById('tribute-input') as HTMLInputElement | null;
    const tributeFloat = tributeInput ? parseFloat(tributeInput.value) : 1;
    if (isNaN(tributeFloat) || tributeFloat <= 0) return;

    this._isPushing = true;
    this.refreshView();

    const entropyBuffer = new Uint8Array(32);
    crypto.getRandomValues(entropyBuffer);
    const hexEntropy = Array.from(entropyBuffer)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const apiBase = this._context.apiBaseUrl.replace(/\/$/, '');
    try {
      const response = await fetch(`${apiBase}/v1/ascent/push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          session_id: this._context.sessionId,
          tribute_micro_xi: Math.round(tributeFloat * 1_000_000),
          klepsydra_entropy: hexEntropy,
        }),
      });

      if (response.ok) {
        const data = (await response.json()) as {
          altitude_mm: number;
          tribute_balance_micro_xi: number;
          phase: string;
          push_count: number;
        };
        this._altitudeMm = data.altitude_mm;
        this._balanceMicroXi = data.tribute_balance_micro_xi;
        this._phase = data.phase;
        this._pushCount = data.push_count;
      }
    } finally {
      if (this._container) {
        this._container.dispatchEvent(
          new CustomEvent('sisyphus:push-resolved', {
            bubbles: true,
            composed: true,
            detail: {
              phase: this._phase,
              altitudeMm: this._altitudeMm,
              balanceMicroXi: this._balanceMicroXi,
              pushCount: this._pushCount,
            },
          })
        );
      }
      this._isPushing = false;
      this.refreshView();
    }
  }

  private refreshView(): void {
    if (!this._shadowRoot) return;

    const altitudeVal = this._shadowRoot.getElementById('altitude-val');
    const balanceVal = this._shadowRoot.getElementById('balance-val');
    const pushesVal = this._shadowRoot.getElementById('pushes-val');
    const phaseText = this._shadowRoot.getElementById('phase-text');
    const boulder = this._shadowRoot.getElementById('boulder');
    const pushBtn = this._shadowRoot.getElementById('push-btn') as HTMLButtonElement | null;

    if (altitudeVal) altitudeVal.textContent = `${(this._altitudeMm / 1000).toFixed(2)} m`;
    if (balanceVal) balanceVal.textContent = (this._balanceMicroXi / 1_000_000).toFixed(2);
    if (pushesVal) pushesVal.textContent = this._pushCount.toString();
    if (phaseText) phaseText.textContent = this._phase;

    if (boulder) {
      const progressRatio = this._altitudeMm / 1_000_000;
      const leftPercent = Math.min(95, Math.max(5, progressRatio * 90 + 5));
      const bottomPercent = Math.min(95, Math.max(5, progressRatio * 90 + 5));
      boulder.style.left = `${leftPercent}%`;
      boulder.style.bottom = `${bottomPercent}%`;
    }

    if (pushBtn) {
      pushBtn.disabled = this._isPushing;
      pushBtn.textContent = this._isPushing ? 'Ascending...' : 'Push Boulder';
    }
  }
}

export const microApp: FederatedMicroApp<AscentAppContext> = new SisyphusAscentFederatedApp();
export default microApp;
