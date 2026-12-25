import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AegisDrawer } from './components/aegis-drawer/aegis-drawer';
import { AscentCanvas } from './components/ascent-canvas/ascent-canvas';
import { AuthModal } from './components/auth-modal/auth-modal';
import { ControlDock } from './components/control-dock/control-dock';
import { TitleOverlay } from './components/title-overlay/title-overlay';
import { AppwriteAuth } from './services/appwrite-auth';
import { AscentApi } from './services/ascent-api';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-root',
  imports: [AscentCanvas, TitleOverlay, ControlDock, AegisDrawer, AuthModal],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly api = inject(AscentApi);
  protected readonly auth = inject(AppwriteAuth);
}
