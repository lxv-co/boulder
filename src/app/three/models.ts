import * as THREE from 'three';
import {
  createBasaltTextureSet,
  createBoulderTextureSet,
  createCausewayTextureSet,
  createRadialShadowTexture,
  createVolcanicGroundTextureSet,
} from './textures';

export const SLOPE_START_X = -21;
export const SLOPE_END_X = 21;
export const SLOPE_RUN = SLOPE_END_X - SLOPE_START_X; // 42m
export const SLOPE_RISE = 21; // 21m rise (~26.57 deg)
export const SLOPE_ANGLE = Math.atan2(SLOPE_RISE, SLOPE_RUN);
export const SLOPE_LENGTH = Math.hypot(SLOPE_RUN, SLOPE_RISE);
export const BOULDER_RADIUS = 1.5;
export const DECK_SURFACE_OFFSET = 0.06;

export function getSlopePointAtRatio(
  ratio: number,
  target = new THREE.Vector3()
): THREE.Vector3 {
  const clamped = Math.max(0, Math.min(1.25, ratio));
  if (clamped <= 1) {
    return target.set(
      SLOPE_START_X + clamped * SLOPE_RUN,
      clamped * SLOPE_RISE + DECK_SURFACE_OFFSET,
      0
    );
  }
  // Over-the-top arc down the far side into the Mountain of Gold
  const over = clamped - 1; // 0..0.25
  const t = Math.min(1, over / 0.25);
  const x = SLOPE_END_X + t * 14.2;
  const y = SLOPE_RISE + DECK_SURFACE_OFFSET + Math.sin(t * Math.PI) * 2.4 - t * t * 15.6;
  return target.set(x, Math.max(5.8, y), 0);
}

export interface BoulderRig {
  root: THREE.Group;
  stoneGroup: THREE.Group;
  massMaterial: THREE.MeshStandardMaterial;
  coreMaterial: THREE.MeshStandardMaterial;
  shadowDisc: THREE.Mesh;
}

export interface SisyphusRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  torsoPivot: THREE.Group;
  headPivot: THREE.Group;
  cloakPivot: THREE.Group;
  leftShoulderPivot: THREE.Group;
  rightShoulderPivot: THREE.Group;
  leftHipPivot: THREE.Group;
  rightHipPivot: THREE.Group;
  shadowDisc: THREE.Mesh;
}

export interface KlepsydraRig {
  root: THREE.Group;
  waterColumn: THREE.Mesh;
  waterMaterial: THREE.MeshStandardMaterial;
  waterUniforms: {
    uTime: { value: number };
    uEnergy: { value: number };
  };
  droplet: THREE.Mesh;
  rippleRing: THREE.Mesh;
  rippleMaterial: THREE.MeshBasicMaterial;
  ringHalo: THREE.Mesh;
}

export interface CraneRig {
  root: THREE.Group;
  jibGroup: THREE.Group;
  pulleyWheel: THREE.Mesh;
  hoistCable: THREE.Mesh;
  hookGroup: THREE.Group;
}

export interface MilestoneMarkerRig {
  ratio: number;
  crystal: THREE.Mesh;
  runeRing: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  worldPos: THREE.Vector3;
}

export interface TartarusWorldResult {
  worldGroup: THREE.Group;
  skyUniforms: {
    uTime: { value: number };
  };
  boulder: BoulderRig;
  sisyphus: SisyphusRig;
  klepsydra: KlepsydraRig;
  crane: CraneRig;
  milestoneMarkers: MilestoneMarkerRig[];
  teasePebbles: THREE.Mesh[];
  brazierFlames: THREE.Mesh[];
  goldMountainRoot: THREE.Group;
  summitBrazierMat: THREE.MeshStandardMaterial;
  disposables: {
    geometries: THREE.BufferGeometry[];
    materials: THREE.Material[];
    textures: THREE.Texture[];
  };
}

function seededNoise(x: number, y: number, z: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Builds the composite Mount Tartarus 3D world with seamless PBR maps,
 * articulated Sisyphus rig, Klepsydra water-shader shrine, and instanced architecture.
 */
export function buildTartarusWorld(
  anisotropy: number,
  isSoftwareGl: boolean
): TartarusWorldResult {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const basaltTex = createBasaltTextureSet(anisotropy);
  const causewayTex = createCausewayTextureSet(anisotropy);
  const boulderTex = createBoulderTextureSet(anisotropy);
  const groundTex = createVolcanicGroundTextureSet(anisotropy);
  const shadowTex = createRadialShadowTexture();
  textures.push(
    basaltTex.map,
    basaltTex.normalMap,
    basaltTex.roughnessMap,
    causewayTex.map,
    causewayTex.normalMap,
    causewayTex.roughnessMap,
    boulderTex.map,
    boulderTex.normalMap,
    boulderTex.roughnessMap,
    groundTex.map,
    groundTex.normalMap,
    groundTex.roughnessMap,
    shadowTex
  );
  if (boulderTex.emissiveMap) {
    textures.push(boulderTex.emissiveMap);
  }

  const worldGroup = new THREE.Group();

  // 0. Atmospheric Tartarus Dusk Sky Dome (seamlessly blends into 0x161c29 fog)
  const skyUniforms = { uTime: { value: 0 } };
  const skyGeo = trackGeo(new THREE.SphereGeometry(185, 24, 16));
  const skyMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec3 vWorldDir;
        void main() {
          float h = clamp(vWorldDir.y, -0.2, 1.0);
          vec3 horizonCol = vec3(0.086, 0.110, 0.161); // matches fog 0x161c29
          vec3 midSkyCol = vec3(0.068, 0.094, 0.155);
          vec3 zenithCol = vec3(0.032, 0.048, 0.088);
          vec3 col = mix(horizonCol, midSkyCol, smoothstep(0.0, 0.28, h));
          col = mix(col, zenithCol, smoothstep(0.24, 0.88, h));

          // Warm distant ember glow toward the Summit (+X)
          float sunSide = max(0.0, dot(normalize(vec3(vWorldDir.x, 0.0, vWorldDir.z)), normalize(vec3(0.85, 0.0, -0.35))));
          float horizonBand = exp(-abs(h - 0.06) * 8.5);
          float pulse = 0.92 + 0.08 * sin(uTime * 0.8);
          col += vec3(0.32, 0.14, 0.04) * sunSide * horizonBand * pulse;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    })
  );
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.frustumCulled = false;
  worldGroup.add(skyDome);

  const basaltMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: basaltTex.map,
      normalMap: basaltTex.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: basaltTex.roughnessMap,
      roughness: 0.92,
      metalness: 0.08,
    })
  );

  const causewayMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: causewayTex.map,
      normalMap: causewayTex.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: causewayTex.roughnessMap,
      roughness: 0.78,
      metalness: 0.12,
    })
  );

  const bronzeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd99b43,
      roughness: 0.28,
      metalness: 0.86,
    })
  );

  const darkMarbleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x353a47,
      roughness: 0.62,
      metalness: 0.15,
    })
  );

  const limestoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xa29482,
      roughness: 0.78,
      metalness: 0.05,
    })
  );

  const volcanicFloorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: groundTex.map,
      normalMap: groundTex.normalMap,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap: groundTex.roughnessMap,
      roughness: 0.94,
      metalness: 0.06,
    })
  );

  // 1. Extended Textured Valley Ground Plain + Organic Mountain Mass
  const plainGeo = trackGeo(new THREE.PlaneGeometry(260, 260, 1, 1));
  const plainMesh = new THREE.Mesh(plainGeo, volcanicFloorMat);
  plainMesh.rotation.x = -Math.PI / 2;
  plainMesh.position.y = -0.05;
  plainMesh.receiveShadow = true;
  worldGroup.add(plainMesh);

  const rampShape = new THREE.Shape();
  rampShape.moveTo(SLOPE_START_X - 8, -0.5);
  rampShape.lineTo(SLOPE_END_X + 5.8, -0.5);
  rampShape.lineTo(SLOPE_END_X + 4.4, SLOPE_RISE - 1.35);
  rampShape.lineTo(SLOPE_END_X, SLOPE_RISE - 1.45);
  rampShape.lineTo(SLOPE_START_X, -1.45);
  rampShape.closePath();

  const mountainCoreGeo = trackGeo(
    new THREE.ExtrudeGeometry(rampShape, {
      depth: 22,
      bevelEnabled: true,
      bevelThickness: 1.4,
      bevelSize: 0.95,
      bevelSegments: 2,
    })
  );
  mountainCoreGeo.translate(0, 0, -11);
  const mountainCore = new THREE.Mesh(mountainCoreGeo, basaltMat);
  mountainCore.castShadow = true;
  mountainCore.receiveShadow = true;
  worldGroup.add(mountainCore);

  // Stepped Basalt Cliffs framing background (-Z)
  const cliffTierGeo = trackGeo(new THREE.CylinderGeometry(7.2, 12.2, 13, 7));
  const cliffCoords: [number, number, number, number][] = [
    [-12, 3.2, -16.5, 1.05],
    [4, 7.2, -17.5, 1.4],
    [19, 12.2, -16.0, 1.65],
    [12, 3.8, -21.5, 1.15],
    [45, 7.5, -15.5, 1.35],
  ];
  cliffCoords.forEach(([cx, cy, cz, scale]) => {
    const cliff = new THREE.Mesh(cliffTierGeo, basaltMat);
    cliff.position.set(cx, cy, cz);
    cliff.scale.set(scale, scale, scale);
    cliff.rotation.y = cx * 0.4;
    cliff.castShadow = true;
    cliff.receiveShadow = true;
    worldGroup.add(cliff);
  });

  // Flat Approach Stone Apron at the foot of Mount Tartarus
  const apronGeo = trackGeo(new THREE.BoxGeometry(7.5, 0.56, 5.8));
  const apron = new THREE.Mesh(apronGeo, darkMarbleMat);
  apron.position.set(SLOPE_START_X - 3.6, -0.22, 0);
  apron.receiveShadow = true;
  worldGroup.add(apron);

  // Sloped Carved Stone Causeway Deck
  const deckGeo = trackGeo(new THREE.BoxGeometry(SLOPE_LENGTH + 1.5, 0.48, 5.6));
  const deck = new THREE.Mesh(deckGeo, causewayMat);
  deck.position.set(
    (SLOPE_START_X + SLOPE_END_X) * 0.5,
    SLOPE_RISE * 0.5 - 0.18,
    0
  );
  deck.rotation.z = SLOPE_ANGLE;
  deck.receiveShadow = true;
  worldGroup.add(deck);

  const curbGeo = trackGeo(new THREE.BoxGeometry(SLOPE_LENGTH + 1.5, 0.26, 0.3));
  [-2.8, 2.8].forEach((zOff) => {
    const curb = new THREE.Mesh(curbGeo, darkMarbleMat);
    curb.position.set(
      (SLOPE_START_X + SLOPE_END_X) * 0.5,
      SLOPE_RISE * 0.5 + 0.08,
      zOff
    );
    curb.rotation.z = SLOPE_ANGLE;
    curb.receiveShadow = true;
    worldGroup.add(curb);
  });

  // 2. Instanced Doric Columns & Warm Torch Braziers flanking the causeway
  const colPositions: { x: number; y: number; z: number; scaleY: number; intact: boolean }[] = [];
  [0.24, 0.56, 0.85].forEach((ratio, idx) => {
    const pos = getSlopePointAtRatio(ratio);
    [-3.7, 3.7].forEach((zSide) => {
      const scaleY = idx === 1 && zSide > 0 ? 0.62 : 1.0;
      colPositions.push({
        x: pos.x,
        y: pos.y - 0.1,
        z: zSide,
        scaleY,
        intact: scaleY === 1.0,
      });
    });
  });

  const colCount = colPositions.length;
  const colBaseGeo = trackGeo(new THREE.BoxGeometry(1.45, 1.45, 1.45));
  const colShaftGeo = trackGeo(new THREE.CylinderGeometry(0.42, 0.52, 4.4, 14));
  const colCapGeo = trackGeo(new THREE.BoxGeometry(1.25, 0.36, 1.25));
  const colBowlGeo = trackGeo(new THREE.CylinderGeometry(0.55, 0.28, 0.38, 10));
  const emberGeo = trackGeo(new THREE.OctahedronGeometry(0.3, 0));

  const summitBrazierMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.65,
      roughness: 0.25,
      metalness: 0.1,
    })
  );

  const colBaseInst = new THREE.InstancedMesh(colBaseGeo, limestoneMat, colCount);
  const colShaftInst = new THREE.InstancedMesh(colShaftGeo, limestoneMat, colCount);
  const intactCols = colPositions.filter((c) => c.intact);
  const colCapInst = new THREE.InstancedMesh(colCapGeo, darkMarbleMat, intactCols.length);
  const colBowlInst = new THREE.InstancedMesh(colBowlGeo, bronzeMat, intactCols.length);
  colShaftInst.castShadow = true;
  colBaseInst.receiveShadow = true;

  const instDummy = new THREE.Object3D();
  let intactIdx = 0;
  const brazierFlames: THREE.Mesh[] = [];

  colPositions.forEach((col, i) => {
    instDummy.position.set(col.x, col.y - 0.25, col.z);
    instDummy.rotation.set(0, 0, 0);
    instDummy.scale.set(1, 1, 1);
    instDummy.updateMatrix();
    colBaseInst.setMatrixAt(i, instDummy.matrix);

    instDummy.position.set(col.x, col.y + 0.45 + 2.2 * col.scaleY, col.z);
    instDummy.scale.set(1, col.scaleY, 1);
    instDummy.updateMatrix();
    colShaftInst.setMatrixAt(i, instDummy.matrix);

    if (col.intact) {
      instDummy.position.set(col.x, col.y + 4.95, col.z);
      instDummy.scale.set(1, 1, 1);
      instDummy.updateMatrix();
      colCapInst.setMatrixAt(intactIdx, instDummy.matrix);

      instDummy.position.set(col.x, col.y + 5.28, col.z);
      instDummy.updateMatrix();
      colBowlInst.setMatrixAt(intactIdx, instDummy.matrix);

      const ember = new THREE.Mesh(emberGeo, summitBrazierMat);
      ember.position.set(col.x, col.y + 5.62, col.z);
      worldGroup.add(ember);
      brazierFlames.push(ember);
      intactIdx++;
    }
  });
  for (const inst of [colBaseInst, colShaftInst, colCapInst, colBowlInst]) {
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    worldGroup.add(inst);
  }

  // 2b. Sacred Elevation Milestone Pylons (25%, 50%, 75%, 90%) — 4 parts each
  const milestoneMarkers: MilestoneMarkerRig[] = [];
  const markerPedestalGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.44, 0.9, 8));
  const markerCollarGeo = trackGeo(new THREE.TorusGeometry(0.35, 0.05, 6, 16));
  const markerCrystalGeo = trackGeo(new THREE.OctahedronGeometry(0.42, 0));
  const markerRuneGeo = trackGeo(new THREE.TorusGeometry(0.56, 0.03, 6, 24));

  [0.25, 0.5, 0.75, 0.9].forEach((mRatio) => {
    const pos = getSlopePointAtRatio(mRatio);
    const markerGroup = new THREE.Group();
    markerGroup.position.set(pos.x, pos.y, 3.15);

    const pedestal = new THREE.Mesh(markerPedestalGeo, darkMarbleMat);
    pedestal.position.y = 0.42;
    pedestal.castShadow = true;
    markerGroup.add(pedestal);

    const collar = new THREE.Mesh(markerCollarGeo, bronzeMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.88;
    markerGroup.add(collar);

    const crystalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: mRatio >= 0.75 ? 0xfbbf24 : 0x38bdf8,
        emissive: mRatio >= 0.75 ? 0xd97706 : 0x0284c7,
        emissiveIntensity: 1.35,
        roughness: 0.16,
        metalness: 0.28,
      })
    );
    const crystal = new THREE.Mesh(markerCrystalGeo, crystalMat);
    crystal.position.y = 1.38;
    crystal.scale.set(0.85, 1.35, 0.85);
    markerGroup.add(crystal);

    const runeRing = new THREE.Mesh(markerRuneGeo, bronzeMat);
    runeRing.position.y = 1.38;
    runeRing.rotation.x = Math.PI * 0.38;
    markerGroup.add(runeRing);

    worldGroup.add(markerGroup);
    milestoneMarkers.push({
      ratio: mRatio,
      crystal,
      runeRing,
      material: crystalMat,
      worldPos: new THREE.Vector3(pos.x, pos.y + 1.38, 3.15),
    });
  });

  // 3. Summit Altar Shrine at SLOPE_END_X
  const summitGroup = new THREE.Group();
  summitGroup.position.set(SLOPE_END_X + 3.2, SLOPE_RISE, 0);

  const altarDeckGeo = trackGeo(new THREE.CylinderGeometry(5.6, 6.4, 0.8, 8));
  const altarDeck = new THREE.Mesh(altarDeckGeo, darkMarbleMat);
  altarDeck.position.y = -0.62;
  altarDeck.receiveShadow = true;
  summitGroup.add(altarDeck);

  const pillarGeo = trackGeo(new THREE.CylinderGeometry(0.48, 0.58, 6.2, 12));
  [-2.8, 2.8].forEach((zPos) => {
    const pillar = new THREE.Mesh(pillarGeo, limestoneMat);
    pillar.position.set(0, 3.1, zPos);
    pillar.castShadow = true;
    summitGroup.add(pillar);
  });

  const lintelGeo = trackGeo(new THREE.BoxGeometry(1.5, 0.9, 7.2));
  const lintel = new THREE.Mesh(lintelGeo, darkMarbleMat);
  lintel.position.set(0, 6.55, 0);
  lintel.castShadow = true;
  summitGroup.add(lintel);

  const brazierCupGeo = trackGeo(new THREE.CylinderGeometry(0.95, 0.45, 0.7, 12));
  const brazierCup = new THREE.Mesh(brazierCupGeo, bronzeMat);
  brazierCup.position.set(0, 7.35, 0);
  summitGroup.add(brazierCup);

  const flameOrbGeo = trackGeo(new THREE.OctahedronGeometry(0.78, 1));
  const flameOrb = new THREE.Mesh(flameOrbGeo, summitBrazierMat);
  flameOrb.position.set(0, 8.2, 0);
  summitGroup.add(flameOrb);
  brazierFlames.push(flameOrb);

  worldGroup.add(summitGroup);

  // 4. InstancedMesh Faceted Basalt Outcrops (44 instances, ±15% scale & tint variation)
  const cragGeo = trackGeo(new THREE.DodecahedronGeometry(2.1, 0));
  const cragPos = cragGeo.attributes['position'] as THREE.BufferAttribute;
  for (let i = 0; i < cragPos.count; i++) {
    const vx = cragPos.getX(i);
    const vy = cragPos.getY(i);
    const vz = cragPos.getZ(i);
    const stretch = vy > 0 ? 1.35 : 0.75;
    cragPos.setXYZ(i, vx * (0.9 + seededNoise(vx, vy, vz) * 0.3), vy * stretch, vz);
  }
  cragGeo.computeVertexNormals();

  const cragCount = 44;
  const cragInstanced = new THREE.InstancedMesh(cragGeo, basaltMat, cragCount);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  for (let i = 0; i < cragCount; i++) {
    const angle = (i / cragCount) * Math.PI * 2;
    const radius = 32 + seededNoise(i, 1, 2) * 32;
    const cx = Math.cos(angle) * radius;
    const cz = Math.sin(angle) * radius;
    const zPos = Math.abs(cz) < 14 ? (cz >= 0 ? 18 + i * 0.15 : -18 - i * 0.15) : cz;
    const scaleFactor = 0.95 + seededNoise(i, 3, 4) * 1.45;
    dummy.position.set(cx, scaleFactor * 0.8 - 0.4, zPos);
    dummy.rotation.set(
      (seededNoise(i, 5, 6) - 0.5) * 0.3,
      seededNoise(i, 7, 8) * Math.PI * 2,
      (seededNoise(i, 9, 10) - 0.5) * 0.3
    );
    dummy.scale.set(
      scaleFactor * (0.9 + seededNoise(i, 2, 1) * 0.35),
      scaleFactor * (0.75 + seededNoise(i, 4, 2) * 0.65),
      scaleFactor * (0.9 + seededNoise(i, 6, 3) * 0.35)
    );
    dummy.updateMatrix();
    cragInstanced.setMatrixAt(i, dummy.matrix);

    const shade = 0.72 + seededNoise(i, 11, 12) * 0.38;
    color.setRGB(shade, shade * 0.95, shade * 0.92);
    cragInstanced.setColorAt(i, color);
  }
  cragInstanced.instanceMatrix.needsUpdate = true;
  if (cragInstanced.instanceColor) cragInstanced.instanceColor.needsUpdate = true;
  cragInstanced.computeBoundingSphere();
  worldGroup.add(cragInstanced);

  // 5. Composite Multi-Part Boulder (mineral veins + bronze bands + rivet bosses + shards + shadow)
  const boulderRoot = new THREE.Group();
  const stoneGroup = new THREE.Group();

  const boulderGeo = trackGeo(new THREE.IcosahedronGeometry(BOULDER_RADIUS, 2));
  const posAttr = boulderGeo.attributes['position'] as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vy = posAttr.getY(i);
    const vz = posAttr.getZ(i);
    const disp = 0.91 + seededNoise(vx * 3.1, vy * 3.1, vz * 3.1) * 0.21;
    posAttr.setXYZ(i, vx * disp, vy * disp, vz * disp);
  }
  boulderGeo.computeVertexNormals();

  const boulderMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: boulderTex.map,
      normalMap: boulderTex.normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: boulderTex.roughnessMap,
      emissiveMap: boulderTex.emissiveMap ?? null,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.22,
      roughness: 0.86,
      metalness: 0.12,
      flatShading: true,
    })
  );
  const boulderMass = new THREE.Mesh(boulderGeo, boulderMat);
  boulderMass.castShadow = true;
  boulderMass.receiveShadow = true;
  stoneGroup.add(boulderMass);

  const bandGeo = trackGeo(new THREE.TorusGeometry(BOULDER_RADIUS * 0.97, 0.08, 8, 28));
  const bandA = new THREE.Mesh(bandGeo, bronzeMat);
  bandA.rotation.y = Math.PI / 4;
  stoneGroup.add(bandA);

  const bandB = new THREE.Mesh(bandGeo, bronzeMat);
  bandB.rotation.x = Math.PI / 2.2;
  stoneGroup.add(bandB);

  const rivetGeo = trackGeo(new THREE.SphereGeometry(0.095, 8, 6));
  const rivetCount = 8;
  const rivetInst = new THREE.InstancedMesh(rivetGeo, bronzeMat, rivetCount);
  for (let i = 0; i < rivetCount; i++) {
    const a = (i / rivetCount) * Math.PI * 2;
    instDummy.position.set(
      Math.cos(a) * BOULDER_RADIUS * 0.97,
      0,
      Math.sin(a) * BOULDER_RADIUS * 0.97
    );
    instDummy.rotation.set(0, 0, 0);
    instDummy.scale.set(1, 1, 1);
    instDummy.updateMatrix();
    rivetInst.setMatrixAt(i, instDummy.matrix);
  }
  rivetInst.rotation.y = Math.PI / 4;
  rivetInst.instanceMatrix.needsUpdate = true;
  rivetInst.computeBoundingSphere();
  stoneGroup.add(rivetInst);

  const coreMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 1.0,
      roughness: 0.24,
      metalness: 0.22,
    })
  );
  const shardGeo = trackGeo(new THREE.OctahedronGeometry(0.34, 0));
  [
    [1.12, 0.58, 0.58],
    [-0.96, -0.45, 0.85],
    [0.2, 0.92, -1.06],
  ].forEach(([sx, sy, sz]) => {
    const shard = new THREE.Mesh(shardGeo, coreMaterial);
    shard.position.set(sx, sy, sz);
    shard.lookAt(0, 0, 0);
    stoneGroup.add(shard);
  });

  stoneGroup.position.y = BOULDER_RADIUS;
  boulderRoot.add(stoneGroup);

  const shadowDiscGeo = trackGeo(new THREE.CircleGeometry(BOULDER_RADIUS * 1.25, 24));
  const shadowDiscMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    })
  );
  const boulderShadow = new THREE.Mesh(shadowDiscGeo, shadowDiscMat);
  boulderShadow.rotation.x = -Math.PI / 2;
  boulderShadow.position.y = 0.025;
  boulderRoot.add(boulderShadow);

  worldGroup.add(boulderRoot);

  // 6. Articulated Sisyphus Sculptural Figure (15 parts with anatomical hip/shoulder/head/cloak pivots)
  const sisyphusRoot = new THREE.Group();
  const sisyphusBody = new THREE.Group();
  sisyphusBody.scale.setScalar(1.22);

  const bronzeSkinMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc98862,
      roughness: 0.42,
      metalness: 0.38,
    })
  );
  const tunicMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe6dfd3,
      roughness: 0.88,
      metalness: 0.02,
    })
  );
  const cloakMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb93829,
      roughness: 0.72,
      metalness: 0.06,
      side: THREE.DoubleSide,
    })
  );

  const legGeo = trackGeo(new THREE.CapsuleGeometry(0.12, 0.58, 4, 8));
  const sandalGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.1, 0.18));

  const buildLegPivot = (zOffset: number, initAngle: number): THREE.Group => {
    const hipPivot = new THREE.Group();
    hipPivot.position.set(0, 0.86, zOffset);
    hipPivot.rotation.z = initAngle;

    const limb = new THREE.Mesh(legGeo, bronzeSkinMat);
    limb.position.set(0, -0.4, 0);
    limb.castShadow = true;
    hipPivot.add(limb);

    const greave = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.125, 0.105, 0.32, 8)),
      bronzeMat
    );
    greave.position.set(0.02, -0.56, 0);
    hipPivot.add(greave);

    const sandal = new THREE.Mesh(sandalGeo, darkMarbleMat);
    sandal.position.set(0.07, -0.78, 0);
    hipPivot.add(sandal);

    return hipPivot;
  };

  const leftHipPivot = buildLegPivot(-0.2, -0.18);
  const rightHipPivot = buildLegPivot(0.2, 0.22);
  sisyphusBody.add(leftHipPivot);
  sisyphusBody.add(rightHipPivot);

  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0.04, 0.86, 0);
  torsoPivot.rotation.z = -0.34;
  sisyphusBody.add(torsoPivot);

  const skirtGeo = trackGeo(new THREE.CylinderGeometry(0.23, 0.34, 0.46, 10));
  const skirt = new THREE.Mesh(skirtGeo, tunicMat);
  skirt.position.set(0, 0.08, 0);
  torsoPivot.add(skirt);

  const beltGeo = trackGeo(new THREE.TorusGeometry(0.24, 0.04, 6, 16));
  const belt = new THREE.Mesh(beltGeo, bronzeMat);
  belt.rotation.x = Math.PI / 2;
  belt.position.set(0, 0.25, 0);
  torsoPivot.add(belt);

  const torsoGeo = trackGeo(new THREE.CapsuleGeometry(0.23, 0.52, 4, 10));
  const torso = new THREE.Mesh(torsoGeo, bronzeSkinMat);
  torso.position.set(0.05, 0.46, 0);
  torso.castShadow = true;
  torsoPivot.add(torso);

  const cloakPivot = new THREE.Group();
  cloakPivot.position.set(-0.18, 0.68, 0);
  cloakPivot.rotation.z = 0.56;
  const cloakGeo = trackGeo(new THREE.ConeGeometry(0.32, 0.88, 6));
  const cloak = new THREE.Mesh(cloakGeo, cloakMat);
  cloak.position.set(0, -0.44, 0);
  cloakPivot.add(cloak);
  torsoPivot.add(cloakPivot);

  const armGeo = trackGeo(new THREE.CapsuleGeometry(0.085, 0.68, 4, 8));
  const bracerGeo = trackGeo(new THREE.CylinderGeometry(0.095, 0.088, 0.24, 8));

  const buildShoulderPivot = (zOffset: number): THREE.Group => {
    const shoulder = new THREE.Group();
    shoulder.position.set(0.18, 0.68, zOffset);
    shoulder.rotation.z = -1.02;

    const arm = new THREE.Mesh(armGeo, bronzeSkinMat);
    arm.position.set(0, 0.36, 0);
    arm.castShadow = true;
    shoulder.add(arm);

    const bracer = new THREE.Mesh(bracerGeo, bronzeMat);
    bracer.position.set(0, 0.52, 0);
    shoulder.add(bracer);

    return shoulder;
  };

  const leftShoulderPivot = buildShoulderPivot(-0.26);
  const rightShoulderPivot = buildShoulderPivot(0.26);
  torsoPivot.add(leftShoulderPivot);
  torsoPivot.add(rightShoulderPivot);

  const headPivot = new THREE.Group();
  headPivot.position.set(0.12, 0.88, 0);
  const headGeo = trackGeo(new THREE.SphereGeometry(0.195, 12, 12));
  const head = new THREE.Mesh(headGeo, bronzeSkinMat);
  head.position.set(0, 0.14, 0);
  head.castShadow = true;
  headPivot.add(head);

  const crownGeo = trackGeo(new THREE.TorusGeometry(0.2, 0.028, 6, 16));
  const crown = new THREE.Mesh(crownGeo, bronzeMat);
  crown.position.set(0, 0.2, 0);
  crown.rotation.x = Math.PI / 2;
  crown.rotation.y = -0.15;
  headPivot.add(crown);
  torsoPivot.add(headPivot);

  sisyphusRoot.add(sisyphusBody);

  const sisyphusShadow = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(0.95, 16)),
    shadowDiscMat
  );
  sisyphusShadow.rotation.x = -Math.PI / 2;
  sisyphusShadow.position.y = 0.02;
  sisyphusRoot.add(sisyphusShadow);

  worldGroup.add(sisyphusRoot);

  // 7. Composite Klepsydra Water-Clock Shrine (Lathe bronze basin + animated water shader)
  const klepsydraRoot = new THREE.Group();
  klepsydraRoot.position.set(SLOPE_START_X + 3.5, 1.65, -6.8);

  const terraceBaseGeo = trackGeo(new THREE.CylinderGeometry(2.55, 3.1, 2.4, 8));
  const terraceBase = new THREE.Mesh(terraceBaseGeo, limestoneMat);
  terraceBase.position.y = -1.2;
  terraceBase.receiveShadow = true;
  klepsydraRoot.add(terraceBase);

  const plinthGeo = trackGeo(new THREE.CylinderGeometry(2.1, 2.5, 0.75, 8));
  const plinth = new THREE.Mesh(plinthGeo, darkMarbleMat);
  plinth.position.y = 0.375;
  plinth.receiveShadow = true;
  klepsydraRoot.add(plinth);

  // Sculpted Bronze Lathe Basin & Collar
  const basinProfile = [
    new THREE.Vector2(0.0, 0.75),
    new THREE.Vector2(1.42, 0.75),
    new THREE.Vector2(1.52, 0.92),
    new THREE.Vector2(1.22, 1.15),
    new THREE.Vector2(0.98, 1.15),
    new THREE.Vector2(0.92, 0.88),
    new THREE.Vector2(0.0, 0.88),
  ];
  const basinGeo = trackGeo(new THREE.LatheGeometry(basinProfile, 24));
  const basinMesh = new THREE.Mesh(basinGeo, bronzeMat);
  klepsydraRoot.add(basinMesh);

  const strutGeo = trackGeo(new THREE.CylinderGeometry(0.09, 0.11, 4.6, 8));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const strut = new THREE.Mesh(strutGeo, bronzeMat);
    strut.position.set(Math.cos(a) * 1.28, 3.0, Math.sin(a) * 1.28);
    strut.castShadow = true;
    klepsydraRoot.add(strut);
  }

  const capRingGeo = trackGeo(new THREE.TorusGeometry(1.34, 0.13, 8, 24));
  const capRing = new THREE.Mesh(capRingGeo, bronzeMat);
  capRing.rotation.x = Math.PI / 2;
  capRing.position.y = 5.3;
  klepsydraRoot.add(capRing);

  const vesselGeo = trackGeo(new THREE.CylinderGeometry(1.04, 0.86, 3.8, 20, 1, false));
  const vesselMat = trackMat(
    isSoftwareGl
      ? new THREE.MeshStandardMaterial({
          color: 0xbae6fd,
          transparent: true,
          opacity: 0.28,
          roughness: 0.2,
          metalness: 0.1,
          depthWrite: false,
        })
      : new THREE.MeshPhysicalMaterial({
          color: 0xe0f2fe,
          transparent: true,
          opacity: 0.42,
          roughness: 0.1,
          metalness: 0.0,
          ior: 1.45,
          depthWrite: false,
        })
  );
  const vessel = new THREE.Mesh(vesselGeo, vesselMat);
  vessel.position.y = 2.9;
  klepsydraRoot.add(vessel);

  const waterUniforms = {
    uTime: { value: 0 },
    uEnergy: { value: 0.2 },
  };
  const waterGeo = trackGeo(new THREE.CylinderGeometry(0.85, 0.72, 3.3, 18));
  waterGeo.translate(0, 1.65, 0);
  const waterMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 1.0,
      roughness: 0.2,
      metalness: 0.12,
    })
  );
  waterMaterial.onBeforeCompile = (shader) => {
    shader.uniforms['uTime'] = waterUniforms.uTime;
    shader.uniforms['uEnergy'] = waterUniforms.uEnergy;
    shader.vertexShader =
      'varying vec3 vWaterLocalPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        vWaterLocalPos = position;
        `
      );
    shader.fragmentShader =
      'uniform float uTime;\nuniform float uEnergy;\nvarying vec3 vWaterLocalPos;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `
        #include <emissivemap_fragment>
        float wave = 0.5 + 0.5 * sin(vWaterLocalPos.y * 9.0 - uTime * 3.4 + sin(vWaterLocalPos.x * 5.0 + uTime * 2.1));
        float topGlow = smoothstep(2.6, 3.3, vWaterLocalPos.y);
        totalEmissiveRadiance *= (0.78 + 0.35 * wave + topGlow * (0.35 + uEnergy * 0.45));
        `
      );
  };

  const waterColumn = new THREE.Mesh(waterGeo, waterMaterial);
  waterColumn.position.y = 1.1;
  klepsydraRoot.add(waterColumn);

  const dropletGeo = trackGeo(new THREE.SphereGeometry(0.12, 10, 10));
  const droplet = new THREE.Mesh(dropletGeo, waterMaterial);
  droplet.position.y = 5.0;
  klepsydraRoot.add(droplet);

  const rippleGeo = trackGeo(new THREE.RingGeometry(0.15, 0.25, 24));
  const rippleMaterial = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  const rippleRing = new THREE.Mesh(rippleGeo, rippleMaterial);
  rippleRing.rotation.x = -Math.PI / 2;
  rippleRing.position.y = 3.5;
  klepsydraRoot.add(rippleRing);

  const haloGeo = trackGeo(new THREE.TorusGeometry(1.62, 0.05, 6, 32));
  const ringHalo = new THREE.Mesh(haloGeo, bronzeMat);
  ringHalo.rotation.x = Math.PI / 2;
  ringHalo.position.y = 1.15;
  klepsydraRoot.add(ringHalo);

  worldGroup.add(klepsydraRoot);

  // 8. Far-Side Mountain of Gold + InstancedMesh 48 Gold Hoard Nuggets
  const goldMountainRoot = new THREE.Group();
  goldMountainRoot.position.set(SLOPE_END_X + 15.2, 0, 0);

  const goldMoundMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xb45309,
      emissiveIntensity: 0.55,
      roughness: 0.22,
      metalness: 0.88,
      flatShading: true,
    })
  );
  const goldAccentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.9,
      roughness: 0.14,
      metalness: 0.94,
    })
  );

  const mainGoldGeo = trackGeo(new THREE.ConeGeometry(8.2, 9.4, 10));
  const mainGoldMound = new THREE.Mesh(mainGoldGeo, goldMoundMat);
  mainGoldMound.position.set(0, 4.4, 0);
  mainGoldMound.receiveShadow = true;
  goldMountainRoot.add(mainGoldMound);

  const sideGoldGeo = trackGeo(new THREE.DodecahedronGeometry(3.4, 0));
  [
    [-3.8, 2.1, 2.4, 1.05],
    [4.0, 2.3, -1.8, 1.15],
    [0.2, 7.2, 0.2, 0.85],
  ].forEach(([gx, gy, gz, gs]) => {
    const mound = new THREE.Mesh(sideGoldGeo, goldMoundMat);
    mound.position.set(gx, gy, gz);
    mound.scale.set(gs * 1.2, gs * 0.78, gs * 1.1);
    goldMountainRoot.add(mound);
  });

  const nuggetGeo = trackGeo(new THREE.OctahedronGeometry(0.55, 0));
  const nuggetCount = 48;
  const nuggetInst = new THREE.InstancedMesh(nuggetGeo, goldAccentMat, nuggetCount);
  for (let i = 0; i < nuggetCount; i++) {
    const angle = (i / nuggetCount) * Math.PI * 6 + seededNoise(i, 1, 9) * 0.4;
    const h = 0.6 + (i / nuggetCount) * 7.2;
    const r = Math.max(0.8, 6.8 * (1 - h / 9.2) + seededNoise(i, 2, 7) * 0.8);
    instDummy.position.set(Math.cos(angle) * r, h, Math.sin(angle) * r);
    instDummy.rotation.set(
      seededNoise(i, 3, 5) * Math.PI,
      seededNoise(i, 4, 6) * Math.PI,
      seededNoise(i, 5, 7) * Math.PI
    );
    const s = 0.65 + seededNoise(i, 8, 9) * 0.75;
    instDummy.scale.set(s, s * 0.85, s);
    instDummy.updateMatrix();
    nuggetInst.setMatrixAt(i, instDummy.matrix);

    const tint = 0.85 + seededNoise(i, 10, 11) * 0.25;
    color.setRGB(tint, tint * 0.9, tint * 0.55);
    nuggetInst.setColorAt(i, color);
  }
  nuggetInst.instanceMatrix.needsUpdate = true;
  if (nuggetInst.instanceColor) nuggetInst.instanceColor.needsUpdate = true;
  nuggetInst.computeBoundingSphere();
  goldMountainRoot.add(nuggetInst);
  worldGroup.add(goldMountainRoot);

  // 9. Summit Tease Loose Pebbles (tumble over the far edge at 99% teeter)
  const teasePebbles: THREE.Mesh[] = [];
  const pebbleGeo = trackGeo(new THREE.DodecahedronGeometry(0.22, 0));
  for (let i = 0; i < 5; i++) {
    const pebble = new THREE.Mesh(pebbleGeo, limestoneMat);
    pebble.visible = false;
    worldGroup.add(pebble);
    teasePebbles.push(pebble);
  }

  // 10. Composite Bronze Crane Rig beside the Base Apron (counterweight + pulley wheel + grapple)
  const craneRoot = new THREE.Group();
  craneRoot.position.set(SLOPE_START_X - 1.5, 0, -8.2);

  const craneBaseGeo = trackGeo(new THREE.CylinderGeometry(1.1, 1.45, 1.0, 8));
  const craneBase = new THREE.Mesh(craneBaseGeo, darkMarbleMat);
  craneBase.position.y = 0.5;
  craneRoot.add(craneBase);

  const craneMastGeo = trackGeo(new THREE.CylinderGeometry(0.22, 0.32, 10.2, 8));
  const craneMast = new THREE.Mesh(craneMastGeo, bronzeMat);
  craneMast.position.y = 5.6;
  craneMast.castShadow = true;
  craneRoot.add(craneMast);

  const jibGroup = new THREE.Group();
  jibGroup.position.set(0, 10.4, 0);

  const jibBeamGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.36, 9.2));
  const jibBeam = new THREE.Mesh(jibBeamGeo, bronzeMat);
  jibBeam.position.set(0, 0, 2.7);
  jibGroup.add(jibBeam);

  const counterGeo = trackGeo(new THREE.BoxGeometry(0.85, 0.72, 1.25));
  const counterweight = new THREE.Mesh(counterGeo, darkMarbleMat);
  counterweight.position.set(0, -0.1, -1.7);
  jibGroup.add(counterweight);

  const pulleyWheelGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.14, 12));
  pulleyWheelGeo.rotateZ(Math.PI / 2);
  const pulleyWheel = new THREE.Mesh(pulleyWheelGeo, darkMarbleMat);
  pulleyWheel.position.set(0, -0.15, 6.8);
  jibGroup.add(pulleyWheel);

  const hoistCableGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 1.0, 6));
  hoistCableGeo.translate(0, -0.5, 0);
  const hoistCable = new THREE.Mesh(hoistCableGeo, darkMarbleMat);
  hoistCable.position.set(0, -0.15, 6.8);
  hoistCable.scale.y = 2.2;
  jibGroup.add(hoistCable);

  const hookGroup = new THREE.Group();
  hookGroup.position.set(0, -2.35, 6.8);
  const hookRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.35, 0.08, 6, 16)),
    bronzeMat
  );
  hookGroup.add(hookRing);
  jibGroup.add(hookGroup);

  craneRoot.add(jibGroup);
  worldGroup.add(craneRoot);

  return {
    worldGroup,
    skyUniforms,
    boulder: {
      root: boulderRoot,
      stoneGroup,
      massMaterial: boulderMat,
      coreMaterial,
      shadowDisc: boulderShadow,
    },
    sisyphus: {
      root: sisyphusRoot,
      bodyGroup: sisyphusBody,
      torsoPivot,
      headPivot,
      cloakPivot,
      leftShoulderPivot,
      rightShoulderPivot,
      leftHipPivot,
      rightHipPivot,
      shadowDisc: sisyphusShadow,
    },
    klepsydra: {
      root: klepsydraRoot,
      waterColumn,
      waterMaterial,
      waterUniforms,
      droplet,
      rippleRing,
      rippleMaterial,
      ringHalo,
    },
    crane: {
      root: craneRoot,
      jibGroup,
      pulleyWheel,
      hoistCable,
      hookGroup,
    },
    milestoneMarkers,
    teasePebbles,
    brazierFlames,
    goldMountainRoot,
    summitBrazierMat,
    disposables: {
      geometries,
      materials,
      textures,
    },
  };
}
