import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  PLATFORM_ID,
  afterNextRender,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { AscentApi } from '../../services/ascent-api';
import { AscentSceneController } from '../../three/ascent-scene';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-ascent-canvas',
  template: `<div #canvasHost class="w-full h-full relative overflow-hidden"></div>`,
  host: {
    class: 'fixed inset-0 block w-full h-full z-0',
    '[attr.data-altitude-mm]': 'api.displayedState()?.altitudeMm ?? 0',
    '[attr.data-phase]': 'api.displayedState()?.phase ?? "IDLE"',
    '[attr.data-push-count]': 'api.displayedState()?.pushCount ?? 0',
  },
})
export class AscentCanvas {
  protected readonly api = inject(AscentApi);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);
  private readonly canvasHost =
    viewChild.required<ElementRef<HTMLDivElement>>('canvasHost');

  private sceneController: AscentSceneController | null = null;

  constructor() {
    afterNextRender(() => {
      if (!isPlatformBrowser(this.platformId)) return;
      const hostEl = this.canvasHost().nativeElement;
      this.sceneController = new AscentSceneController(hostEl);
      this.syncController();
    });

    effect(() => {
      this.api.displayedState();
      this.api.isBusy();
      this.api.appState();
      this.api.cameraPreset();
      this.api.wagerFlash();
      this.api.tapperState();
      this.api.heaveSeq();
      this.api.chalkSeq();
      this.syncController();
    });

    this.destroyRef.onDestroy(() => {
      this.sceneController?.dispose();
      this.sceneController = null;
    });
  }

  private syncController(): void {
    if (!this.sceneController) return;
    const state = this.api.displayedState();
    const tapper = this.api.tapperState();
    this.sceneController.setTitleMode(this.api.appState() === 'title');
    this.sceneController.setCameraPreset(this.api.cameraPreset());
    this.sceneController.updateAscentState({
      altitudeMm: state?.altitudeMm ?? 0,
      balanceMicroXi: state?.balanceMicroXi ?? 25_000_000,
      phase: state?.phase ?? 'IDLE',
      isPushing: this.api.isBusy(),
      wagerFlash: this.api.wagerFlash(),
      tapper: {
        phase: tapper.phase,
        progressRatio: tapper.progressRatio,
        chargePower: tapper.chargePower,
        stance: tapper.stance,
        boulderTier: tapper.boulderTier,
        teeterElapsedSec: tapper.teeterElapsedSec,
        craneElapsedSec: tapper.craneElapsedSec,
        heaveSeq: this.api.heaveSeq(),
        heaveSurge: this.api.heaveSurge(),
        chalkSeq: this.api.chalkSeq(),
        brokenMarkers: tapper.brokenMarkers,
      },
    });
  }
}
