import { Platform } from 'obsidian';

interface Monitor {
  on(event: 'lock-screen', handler: () => void): void;
  removeListener(event: 'lock-screen', handler: () => void): void;
}

function desktopMonitor(): Monitor | undefined {
  try {
    if (!Platform.isMacOS && !Platform.isWin) return undefined;
    const host = window as unknown as {require(id: string): {remote?: {powerMonitor?: Monitor}}};
    return host.require('electron').remote?.powerMonitor;
  } catch { return undefined; }
}

export type LockSettings = {idleLock: boolean; idleMinutes: number; screenLock: boolean};

export function lockSettings(saved?: Partial<LockSettings>): LockSettings {
  const minutes = saved?.idleMinutes;
  return {
    idleLock: saved?.idleLock === true,
    idleMinutes: minutes && Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 ? minutes : 5,
    screenLock: saved?.screenLock === true
  };
}

export class DiaryAutoLock {
  private monitor = desktopMonitor();
  private listening = false;
  private timeout = 0;
  private timer?: number;
  private last?: number;
  constructor(private lock: () => void) {}

  get supportsScreen() { return !!this.monitor; }

  configure(settings: LockSettings) {
    const listen = !!this.monitor && settings.screenLock;
    if (listen !== this.listening) {
      if (listen) this.monitor?.on('lock-screen',this.screen);
      else this.monitor?.removeListener('lock-screen',this.screen);
      this.listening = listen;
    }
    const timeout = settings.idleLock ? settings.idleMinutes * 60000 : 0;
    if (!this.timeout && timeout && this.last !== undefined) this.last = Date.now();
    this.timeout = timeout;
    this.check();
  }

  // Loading another month's entries must not restart the countdown.
  arm() {
    if (this.last !== undefined) return;
    this.last = Date.now();
    this.check();
  }

  reset() {
    window.clearTimeout(this.timer);
    this.last = undefined;
  }

  dispose() {
    this.reset();
    if (this.listening) this.monitor?.removeListener('lock-screen',this.screen);
    this.listening = false;
  }

  private screen = () => {
    if (this.listening && this.last !== undefined) this.lock();
  };

  activity() {
    if (this.last === undefined || !this.timeout) return;
    const now = Date.now();
    if (now - this.last >= this.timeout) return this.lock();
    this.last = now;
    // The scheduled check will recalculate the remaining time.
  }

  check = () => {
    window.clearTimeout(this.timer);
    if (!this.timeout || this.last === undefined) return;
    const remaining = this.last + this.timeout - Date.now();
    if (remaining <= 0) return this.lock();
    this.timer = window.setTimeout(this.check,remaining);
  };
}
