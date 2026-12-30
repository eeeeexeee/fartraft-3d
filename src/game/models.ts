import * as THREE from 'three';
import type { CourseData, PlayerColorKey, Seat } from '../types';
import { PLAYER_COLORS, SEAT_DEFS, SEATS } from './constants';

export interface CharacterRig {
  seat: Seat;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  headMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  squash: number; // > 0 on burst
  wiggle: number; // > 0 when slapped
  chargeGlow: THREE.Mesh;
  chargeGlowMat: THREE.MeshBasicMaterial;
  stunStars: THREE.Group;
  youRing: THREE.Mesh;
  youRingMat: THREE.MeshBasicMaterial;
  youMarker: THREE.Sprite;
}

export interface RaftRig {
  root: THREE.Group;
  raftBody: THREE.Group;
  woodMats: THREE.MeshStandardMaterial[];
  characters: Record<Seat, CharacterRig>;
}

const WOOD_TONES = [0x9c6638, 0x8d582e, 0xa87141, 0x7f4f28, 0x996236];

function makeLowPolyMat(color: number, roughness = 0.78, metalness = 0.04): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    flatShading: true,
  });
}

export function createRaftRig(): RaftRig {
  const root = new THREE.Group();
  const raftBody = new THREE.Group();
  root.add(raftBody);

  const woodMats: THREE.MeshStandardMaterial[] = [];

  // 7 main longitudinal raft logs lashed side by side
  const logCount = 7;
  const logRadius = 0.255;
  const logSpacing = 0.47;
  const logGeo = new THREE.CylinderGeometry(logRadius, logRadius * 0.96, 3.25, 8);
  logGeo.rotateX(Math.PI / 2);

  for (let i = 0; i < logCount; i++) {
    const tone = WOOD_TONES[i % WOOD_TONES.length];
    const mat = makeLowPolyMat(tone, 0.85, 0.02);
    woodMats.push(mat);

    const log = new THREE.Mesh(logGeo, mat);
    const xOffset = (i - (logCount - 1) / 2) * logSpacing;
    // Slight organic length stagger
    const lenScale = i === 0 || i === logCount - 1 ? 0.9 : 0.98 + ((i * 3) % 2) * 0.04;
    log.scale.set(1, 1, lenScale);
    log.position.set(xOffset, 0.06, ((i % 3) - 1) * 0.07);
    log.castShadow = true;
    log.receiveShadow = true;
    raftBody.add(log);

    // Lighter wood cut end caps
    const capGeo = new THREE.CircleGeometry(logRadius * 0.82, 8);
    const capMat = makeLowPolyMat(0xcfa16e, 0.9, 0);
    const frontCap = new THREE.Mesh(capGeo, capMat);
    frontCap.rotation.y = Math.PI;
    frontCap.position.set(xOffset, 0.06, -1.63 * lenScale + ((i % 3) - 1) * 0.07);
    raftBody.add(frontCap);

    const backCap = new THREE.Mesh(capGeo, capMat);
    backCap.position.set(xOffset, 0.06, 1.63 * lenScale + ((i % 3) - 1) * 0.07);
    raftBody.add(backCap);
  }

  // 2 horizontal cross-beams underneath/over to lash the raft together
  const crossGeo = new THREE.CylinderGeometry(0.16, 0.16, 3.38, 7);
  crossGeo.rotateZ(Math.PI / 2);
  const crossMat = makeLowPolyMat(0x734420, 0.88, 0);
  woodMats.push(crossMat);

  for (const zPos of [-0.95, 0.95]) {
    const beam = new THREE.Mesh(crossGeo, crossMat);
    beam.position.set(0, -0.09, zPos);
    beam.castShadow = true;
    raftBody.add(beam);

    // Deck top strap plank
    const topPlank = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.08, 0.24), crossMat);
    topPlank.position.set(0, 0.3, zPos);
    topPlank.castShadow = true;
    raftBody.add(topPlank);
  }

  // Woven rope lashing meshes wrapping the corners and intersections
  const ropeMat = makeLowPolyMat(0xd9be82, 0.95, 0);
  const ropeBandGeo = new THREE.TorusGeometry(0.28, 0.055, 5, 8);
  for (const zPos of [-0.95, 0.95]) {
    for (const xPos of [-1.36, -0.47, 0.47, 1.36]) {
      const rope = new THREE.Mesh(ropeBandGeo, ropeMat);
      rope.position.set(xPos, 0.12, zPos);
      rope.rotation.y = Math.PI / 4;
      raftBody.add(rope);
    }
  }
  // Outer perimeter rope loop
  const rimGeo = new THREE.TorusGeometry(1.58, 0.04, 5, 16);
  const rim = new THREE.Mesh(rimGeo, ropeMat);
  rim.rotation.x = Math.PI / 2;
  rim.scale.set(1.04, 1.08, 1);
  rim.position.y = 0.23;
  raftBody.add(rim);

  // Subtle wooden crate/center pad + front bow arrow so forward direction is unmistakable
  const padGeo = new THREE.BoxGeometry(1.1, 0.1, 1.1);
  const padMat = makeLowPolyMat(0xba844f, 0.85, 0);
  const pad = new THREE.Mesh(padGeo, padMat);
  pad.position.set(0, 0.29, 0);
  pad.receiveShadow = true;
  raftBody.add(pad);

  const arrowGeo = new THREE.ConeGeometry(0.32, 0.58, 4);
  arrowGeo.rotateX(-Math.PI / 2);
  const arrowMat = makeLowPolyMat(0xffe066, 0.65, 0.08);
  const arrow = new THREE.Mesh(arrowGeo, arrowMat);
  arrow.position.set(0, 0.36, -0.1);
  raftBody.add(arrow);

  // Build 4 cute low-poly characters clinging to N, E, S, W edges
  const characters = {} as Record<Seat, CharacterRig>;
  for (const seat of SEATS) {
    const rig = createCharacterRig(seat);
    raftBody.add(rig.root);
    characters[seat] = rig;
  }

  return { root, raftBody, woodMats, characters };
}

function createCharacterRig(seat: Seat): CharacterRig {
  const def = SEAT_DEFS[seat];
  const colorDef = PLAYER_COLORS[def.defaultColor];

  const root = new THREE.Group();
  root.position.set(def.localX, 0.32, def.localZ);
  root.rotation.y = def.yawOffset;

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const bodyMat = makeLowPolyMat(colorDef.num, 0.52, 0.04);
  const headMat = makeLowPolyMat(colorDef.num, 0.5, 0.04);
  const skinMat = makeLowPolyMat(0xffe3cc, 0.68, 0);
  const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x1b2230 });
  const blushMat = new THREE.MeshBasicMaterial({ color: 0xff8ea8 });

  // Seat color ring on deck edge
  const ringMat = new THREE.MeshBasicMaterial({
    color: colorDef.num,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.48, 12), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(0, -0.02, 0.05);
  root.add(ring);

  // Charge aura glow sphere positioned behind the character's butt
  const chargeGlowMat = new THREE.MeshBasicMaterial({
    color: colorDef.cloudNum,
    transparent: true,
    opacity: 0,
  });
  const chargeGlow = new THREE.Mesh(new THREE.IcosahedronGeometry(0.36, 1), chargeGlowMat);
  chargeGlow.position.set(0, 0.25, -0.35);
  bodyPivot.add(chargeGlow);

  // Chubby bean-shaped torso leaning over the log edge (clinging inward, butt facing outward -Z in local rig)
  const torsoGeo = new THREE.CapsuleGeometry(0.28, 0.26, 6, 8);
  const torso = new THREE.Mesh(torsoGeo, bodyMat);
  torso.position.set(0, 0.34, 0.02);
  torso.rotation.x = 0.28; // leans slightly inward holding on
  torso.castShadow = true;
  bodyPivot.add(torso);

  // Cute round cheeks/butt facing outward (-Z)
  const cheekGeo = new THREE.SphereGeometry(0.16, 7, 6);
  const leftCheek = new THREE.Mesh(cheekGeo, bodyMat);
  leftCheek.position.set(-0.12, 0.2, -0.22);
  bodyPivot.add(leftCheek);
  const rightCheek = new THREE.Mesh(cheekGeo, bodyMat);
  rightCheek.position.set(0.12, 0.2, -0.22);
  bodyPivot.add(rightCheek);

  // Round expressive head
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.25, 1), headMat);
  head.position.set(0, 0.72, 0.1);
  head.castShadow = true;
  bodyPivot.add(head);

  // Face plate looking slightly sideways/inward so camera sees cute expressions
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.19, 8, 6), skinMat);
  face.position.set(0, 0.71, 0.2);
  face.scale.set(0.95, 0.85, 0.7);
  bodyPivot.add(face);

  // Glossy eyes
  for (const sx of [-0.075, 0.075]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.048, 6, 6), eyeWhiteMat);
    eye.position.set(sx, 0.75, 0.32);
    bodyPivot.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 6), pupilMat);
    pupil.position.set(sx, 0.745, 0.355);
    bodyPivot.add(pupil);
    const blush = new THREE.Mesh(new THREE.SphereGeometry(0.036, 6, 5), blushMat);
    blush.scale.set(1.2, 0.7, 0.4);
    blush.position.set(sx * 1.45, 0.68, 0.31);
    bodyPivot.add(blush);
  }

  // Little sprout/tuft hat accent on top of head sharing bodyMat so custom colors tint the whole character
  const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.22, 5), bodyMat);
  tuft.position.set(0, 0.98, 0.08);
  tuft.rotation.x = -0.2;
  bodyPivot.add(tuft);

  // Clinging arms gripping the raft edge
  const armGeo = new THREE.CapsuleGeometry(0.085, 0.24, 4, 6);
  const leftArm = new THREE.Mesh(armGeo, bodyMat);
  leftArm.position.set(-0.27, 0.36, 0.22);
  leftArm.rotation.set(Math.PI * 0.38, 0, 0.32);
  bodyPivot.add(leftArm);

  const rightArm = new THREE.Mesh(armGeo, bodyMat);
  rightArm.position.set(0.27, 0.36, 0.22);
  rightArm.rotation.set(Math.PI * 0.38, 0, -0.32);
  bodyPivot.add(rightArm);

  // Cute dangling legs over the water edge
  const legGeo = new THREE.CapsuleGeometry(0.085, 0.22, 4, 6);
  const leftLeg = new THREE.Mesh(legGeo, bodyMat);
  leftLeg.position.set(-0.15, 0.06, -0.18);
  leftLeg.rotation.x = -0.55;
  bodyPivot.add(leftLeg);

  const rightLeg = new THREE.Mesh(legGeo, bodyMat);
  rightLeg.position.set(0.15, 0.06, -0.18);
  rightLeg.rotation.x = -0.55;
  bodyPivot.add(rightLeg);

  // Spinning stun stars shown when slapped
  const stunStars = new THREE.Group();
  stunStars.position.set(0, 1.12, 0.1);
  stunStars.visible = false;
  const starGeo = new THREE.OctahedronGeometry(0.09, 0);
  const starMat = new THREE.MeshBasicMaterial({ color: 0xffe44d });
  for (let i = 0; i < 3; i++) {
    const star = new THREE.Mesh(starGeo, starMat);
    const a = (i / 3) * Math.PI * 2;
    star.position.set(Math.cos(a) * 0.3, 0, Math.sin(a) * 0.3);
    stunStars.add(star);
  }
  bodyPivot.add(stunStars);

  // Local player highlight: glowing golden ring on deck + crisp billboard "YOU ▼" sprite
  const youRingMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
  });
  const youRing = new THREE.Mesh(new THREE.RingGeometry(0.49, 0.68, 20), youRingMat);
  youRing.rotation.x = -Math.PI / 2;
  youRing.position.set(0, 0.015, 0.05);
  youRing.visible = false;
  root.add(youRing);

  const youMarker = createYouMarkerSprite();
  youMarker.position.set(0, 1.62, 0.08);
  youMarker.visible = false;
  root.add(youMarker);

  return {
    seat,
    root,
    bodyPivot,
    bodyMat,
    headMat,
    ringMat,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    squash: 0,
    wiggle: 0,
    chargeGlow,
    chargeGlowMat,
    stunStars,
    youRing,
    youRingMat,
    youMarker,
  };
}

function createYouMarkerSprite(): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 128);
    // Pill badge
    ctx.fillStyle = '#ffd23f';
    ctx.strokeStyle = '#102330';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.roundRect(38, 12, 180, 68, 34);
    ctx.fill();
    ctx.stroke();

    // Pointer triangle
    ctx.beginPath();
    ctx.moveTo(106, 76);
    ctx.lineTo(150, 76);
    ctx.lineTo(128, 114);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Re-fill pill bottom seam cleanly
    ctx.fillStyle = '#ffd23f';
    ctx.fillRect(104, 68, 48, 14);

    // Bold label
    ctx.fillStyle = '#102330';
    ctx.font = '900 44px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('YOU', 128, 47);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.38, 0.69, 1);
  sprite.renderOrder = 20;
  return sprite;
}

export function setCharacterColor(rig: CharacterRig, colorKey: PlayerColorKey): void {
  const def = PLAYER_COLORS[colorKey];
  rig.bodyMat.color.setHex(def.num);
  rig.headMat.color.setHex(def.num);
  rig.ringMat.color.setHex(def.num);
  rig.chargeGlowMat.color.setHex(def.cloudNum);
}

export interface WorldRefs {
  group: THREE.Group;
  waterMesh: THREE.Mesh;
  waterGeo: THREE.PlaneGeometry;
  waterBaseY: Float32Array;
  foamStreaks: THREE.Mesh[];
  movingLogMeshes: THREE.Group[];
  finishBanner: THREE.Mesh;
}

/**
 * Builds the entire low-poly river environment for a deterministic CourseData.
 */
export function buildCourseWorld(course: CourseData): WorldRefs {
  const group = new THREE.Group();
  const { preset } = course;
  const totalLen = preset.courseLength + 120;
  const startZ = 34;

  // --- Stylized Animated River Water Plane ---
  const waterWidth = preset.riverHalfWidth * 2 + 12;
  const segX = 28;
  const segZ = 96;
  const waterGeo = new THREE.PlaneGeometry(waterWidth, totalLen, segX, segZ);
  waterGeo.rotateX(-Math.PI / 2);

  const posAttr = waterGeo.attributes.position as THREE.BufferAttribute;
  const waterBaseY = new Float32Array(posAttr.count);
  for (let i = 0; i < posAttr.count; i++) {
    const zLocal = posAttr.getZ(i);
    const zWorld = zLocal + (startZ - totalLen / 2);
    const center = course.getCenterX(zWorld);
    posAttr.setX(i, posAttr.getX(i) + center);
    waterBaseY[i] = 0;
  }
  waterGeo.computeVertexNormals();

  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x1cb7d4,
    emissive: 0x064e63,
    emissiveIntensity: 0.22,
    roughness: 0.26,
    metalness: 0.14,
    flatShading: true,
    transparent: true,
    opacity: 0.92,
  });
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.set(0, -0.05, startZ - totalLen / 2);
  waterMesh.receiveShadow = true;
  group.add(waterMesh);

  // Subtle scrolling white foam line ribbons on top of the water
  const foamStreaks: THREE.Mesh[] = [];
  const foamMat = new THREE.MeshBasicMaterial({
    color: 0xe6fbff,
    transparent: true,
    opacity: 0.48,
  });
  const foamGeo = new THREE.BoxGeometry(0.28, 0.03, 5.2);
  for (let i = 0; i < 42; i++) {
    const z = startZ - (i / 42) * totalLen;
    const laneOffset = ((i * 73) % 100) / 100 - 0.5;
    const streak = new THREE.Mesh(foamGeo, foamMat);
    streak.position.set(course.getCenterX(z) + laneOffset * (preset.riverHalfWidth * 1.65), 0.02, z);
    streak.userData = { laneOffset };
    group.add(streak);
    foamStreaks.push(streak);
  }

  // Deep riverbed underneath water so transparency has bright turquoise depth
  const bedGeo = new THREE.PlaneGeometry(waterWidth + 8, totalLen, 12, 36);
  bedGeo.rotateX(-Math.PI / 2);
  const bedPos = bedGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < bedPos.count; i++) {
    const zw = bedPos.getZ(i) + (startZ - totalLen / 2);
    bedPos.setX(i, bedPos.getX(i) + course.getCenterX(zw));
  }
  const bedMat = new THREE.MeshBasicMaterial({ color: 0x0a6d85 });
  const bedMesh = new THREE.Mesh(bedGeo, bedMat);
  bedMesh.position.set(0, -1.8, startZ - totalLen / 2);
  group.add(bedMesh);

  // --- Raised Grassy Riverbanks (both sides) ---
  for (const side of [-1, 1]) {
    const bankGeo = buildBankGeometry(course, side, startZ, totalLen, 72);
    const bankMat = makeLowPolyMat(0x5bb84f, 0.92, 0.0);
    const bank = new THREE.Mesh(bankGeo, bankMat);
    bank.receiveShadow = true;
    bank.castShadow = true;
    group.add(bank);

    // Sandy/pebble inner shoreline strip
    const shoreGeo = buildShoreGeometry(course, side, startZ, totalLen, 72);
    const shoreMat = makeLowPolyMat(0xe5c88c, 0.95, 0.0);
    const shore = new THREE.Mesh(shoreGeo, shoreMat);
    shore.receiveShadow = true;
    group.add(shore);
  }

  // --- Low-Poly Trees along the banks ---
  const trunkGeo = new THREE.CylinderGeometry(0.28, 0.38, 1.8, 6);
  const trunkMat = makeLowPolyMat(0x7c4e2a, 0.92, 0);
  const pineGeo1 = new THREE.ConeGeometry(1.45, 2.7, 6);
  const pineGeo2 = new THREE.ConeGeometry(1.05, 2.1, 6);
  const roundGeo = new THREE.IcosahedronGeometry(1.35, 0);
  const foliageMats = [
    makeLowPolyMat(0x2f8f46, 0.85, 0),
    makeLowPolyMat(0x45ad4b, 0.85, 0),
    makeLowPolyMat(0x72c248, 0.85, 0),
  ];

  for (const tree of course.trees) {
    const tGroup = new THREE.Group();
    tGroup.position.set(tree.x, 1.55, tree.z);
    tGroup.rotation.y = tree.rotation;
    tGroup.scale.setScalar(tree.scale);

    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.y = 0.9;
    trunk.castShadow = true;
    tGroup.add(trunk);

    const fMat = foliageMats[tree.variant % foliageMats.length];
    if (tree.variant % 2 === 0) {
      const c1 = new THREE.Mesh(pineGeo1, fMat);
      c1.position.y = 2.45;
      c1.castShadow = true;
      tGroup.add(c1);
      const c2 = new THREE.Mesh(pineGeo2, fMat);
      c2.position.y = 3.75;
      c2.castShadow = true;
      tGroup.add(c2);
    } else {
      const crown = new THREE.Mesh(roundGeo, fMat);
      crown.position.y = 2.8;
      crown.scale.set(1.1, 0.95, 1.1);
      crown.castShadow = true;
      tGroup.add(crown);
    }

    group.add(tGroup);
  }

  // --- Jagged Rock Colliders with White Foam Rings ---
  const rockMat = makeLowPolyMat(0x7f8a96, 0.88, 0.08);
  const rockHighlightMat = makeLowPolyMat(0x98a4b0, 0.82, 0.05);
  const rockFoamMat = new THREE.MeshBasicMaterial({
    color: 0xe6fcff,
    transparent: true,
    opacity: 0.58,
    side: THREE.DoubleSide,
  });

  for (const rock of course.rocks) {
    const rGroup = new THREE.Group();
    rGroup.position.set(rock.x, 0, rock.z);

    const mainGeo = new THREE.DodecahedronGeometry(rock.radius, 0);
    const main = new THREE.Mesh(mainGeo, rock.variant === 0 ? rockMat : rockHighlightMat);
    main.scale.set(1.0, rock.height / Math.max(0.8, rock.radius), 0.95);
    main.position.y = rock.height * 0.3;
    main.rotation.set(rock.rotation * 0.3, rock.rotation, rock.variant * 0.4);
    main.castShadow = true;
    main.receiveShadow = true;
    rGroup.add(main);

    // Secondary jagged shard
    const shard = new THREE.Mesh(new THREE.OctahedronGeometry(rock.radius * 0.58, 0), rockMat);
    shard.position.set(rock.radius * 0.48, rock.height * 0.25, -rock.radius * 0.35);
    shard.scale.set(0.9, 1.2, 0.8);
    shard.rotation.y = rock.rotation * 1.4;
    shard.castShadow = true;
    rGroup.add(shard);

    // White water ripple ring at base
    const foamRing = new THREE.Mesh(new THREE.RingGeometry(rock.radius * 0.92, rock.radius * 1.28, 12), rockFoamMat);
    foamRing.rotation.x = -Math.PI / 2;
    foamRing.position.y = 0.04;
    rGroup.add(foamRing);

    group.add(rGroup);
  }

  // --- Wooden Slalom Gate Posts ---
  const postMat = makeLowPolyMat(0x6e3f1d, 0.88, 0);
  const flagMats = [makeLowPolyMat(0xff5e5b, 0.65, 0), makeLowPolyMat(0xffd93d, 0.65, 0)];
  for (const gate of course.gates) {
    const gGroup = new THREE.Group();
    gGroup.position.set(gate.x, 0, gate.z);

    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(gate.postRadius * 0.78, gate.postRadius, 4.4, 7), postMat);
      post.position.set(side * gate.halfWidth, 1.85, 0);
      post.rotation.z = side * gate.tilt;
      post.castShadow = true;
      gGroup.add(post);

      // Bright painted tip ring so gates read effortlessly from the chase camera
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(gate.postRadius * 0.86, gate.postRadius * 0.86, 0.45, 7), flagMats[gate.id % 2]);
      cap.position.set(side * gate.halfWidth, 3.65, 0);
      cap.rotation.z = side * gate.tilt;
      gGroup.add(cap);
    }

    // Overhead rope + pennant triangles
    const ropeBar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, gate.halfWidth * 2, 5), makeLowPolyMat(0xd9be82, 0.9, 0));
    ropeBar.rotation.z = Math.PI / 2;
    ropeBar.position.set(0, 3.7, 0);
    gGroup.add(ropeBar);

    const pennantGeo = new THREE.ConeGeometry(0.32, 0.65, 3);
    pennantGeo.rotateX(Math.PI);
    const pCount = 5;
    for (let p = 0; p < pCount; p++) {
      const px = -gate.halfWidth * 0.75 + (p / (pCount - 1)) * gate.halfWidth * 1.5;
      const pennant = new THREE.Mesh(pennantGeo, flagMats[(p + gate.id) % 2]);
      pennant.position.set(px, 3.35, 0);
      gGroup.add(pennant);
    }

    group.add(gGroup);
  }

  // --- Moving Floating Hazard Logs ---
  const movingLogMeshes: THREE.Group[] = [];
  const hazardLogMat = makeLowPolyMat(0x5e3418, 0.88, 0);
  const hazardBandMat = makeLowPolyMat(0xff7733, 0.65, 0);
  for (const log of course.logs) {
    const lGroup = new THREE.Group();
    lGroup.position.set(log.currentX, 0.04, log.z);

    const cylGeo = new THREE.CylinderGeometry(log.radius, log.radius * 0.94, log.halfLength * 2, 8);
    cylGeo.rotateZ(Math.PI / 2);
    const mesh = new THREE.Mesh(cylGeo, hazardLogMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    lGroup.add(mesh);

    // Orange warning bands so drifting logs stand out vividly in teal water
    const bandGeo = new THREE.CylinderGeometry(log.radius + 0.03, log.radius + 0.03, 0.35, 8);
    bandGeo.rotateZ(Math.PI / 2);
    for (const bx of [-log.halfLength * 0.55, log.halfLength * 0.55]) {
      const band = new THREE.Mesh(bandGeo, hazardBandMat);
      band.position.x = bx;
      lGroup.add(band);
    }

    group.add(lGroup);
    movingLogMeshes.push(lGroup);
  }

  // --- 3D Finish Line Arch ---
  const finishZ = -preset.courseLength;
  const finishX = course.getCenterX(finishZ);
  const finishGroup = new THREE.Group();
  finishGroup.position.set(finishX, 0, finishZ);

  const archHalf = preset.riverHalfWidth - 0.8;
  for (const side of [-1, 1]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.15, 7.2, 1.15), makeLowPolyMat(0xfafafa, 0.55, 0.05));
    pillar.position.set(side * archHalf, 3.2, 0);
    pillar.castShadow = true;
    finishGroup.add(pillar);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.22, 1.1, 1.22), makeLowPolyMat(0xff4757, 0.55, 0.05));
    stripe.position.set(side * archHalf, 5.2, 0);
    finishGroup.add(stripe);
  }

  // Checkered canvas banner texture
  const bannerCanvas = document.createElement('canvas');
  bannerCanvas.width = 512;
  bannerCanvas.height = 128;
  const bCtx = bannerCanvas.getContext('2d');
  if (bCtx) {
    const cell = 32;
    for (let y = 0; y < 128; y += cell) {
      for (let x = 0; x < 512; x += cell) {
        bCtx.fillStyle = ((x / cell + y / cell) % 2 === 0) ? '#ffffff' : '#182230';
        bCtx.fillRect(x, y, cell, cell);
      }
    }
    bCtx.fillStyle = '#ffd23f';
    bCtx.fillRect(0, 0, 512, 10);
    bCtx.fillRect(0, 118, 512, 10);
    bCtx.fillStyle = '#ff4757';
    bCtx.font = '900 54px sans-serif';
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.strokeStyle = '#ffffff';
    bCtx.lineWidth = 8;
    bCtx.strokeText('FINISH!', 256, 66);
    bCtx.fillText('FINISH!', 256, 66);
  }
  const bannerTex = new THREE.CanvasTexture(bannerCanvas);
  const finishBanner = new THREE.Mesh(
    new THREE.BoxGeometry(archHalf * 2 + 1.0, 2.0, 0.3),
    new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.5 }),
  );
  finishBanner.position.set(0, 6.2, 0);
  finishBanner.castShadow = true;
  finishGroup.add(finishBanner);

  // Floating checkered buoy line at water level
  const buoyGeo = new THREE.SphereGeometry(0.42, 8, 6);
  for (let i = 0; i <= 10; i++) {
    const bx = -archHalf + (i / 10) * archHalf * 2;
    const buoy = new THREE.Mesh(buoyGeo, makeLowPolyMat(i % 2 === 0 ? 0xffffff : 0xff4757, 0.5, 0));
    buoy.position.set(bx, 0.08, 0);
    finishGroup.add(buoy);
  }

  group.add(finishGroup);

  return {
    group,
    waterMesh,
    waterGeo,
    waterBaseY,
    foamStreaks,
    movingLogMeshes,
    finishBanner,
  };
}

function buildBankGeometry(course: CourseData, side: number, startZ: number, totalLen: number, steps: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const halfW = course.preset.riverHalfWidth;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const z = startZ - t * totalLen;
    const cx = course.getCenterX(z);
    const wave = Math.sin(z * 0.08 + side * 1.4) * 0.7;

    // 3 profile vertices: inner slope base -> grassy ridge -> outer plateau
    const x0 = cx + side * (halfW + 0.25);
    const y0 = -0.35;
    const x1 = cx + side * (halfW + 3.1 + wave * 0.4);
    const y1 = 1.65 + wave * 0.22;
    const x2 = cx + side * (halfW + 34);
    const y2 = 2.6 + wave * 0.45;

    positions.push(x0, y0, z, x1, y1, z, x2, y2, z);
  }

  for (let i = 0; i < steps; i++) {
    const a = i * 3;
    const b = (i + 1) * 3;
    if (side === 1) {
      indices.push(a, a + 1, b, a + 1, b + 1, b);
      indices.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
    } else {
      indices.push(a, b, a + 1, a + 1, b, b + 1);
      indices.push(a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildShoreGeometry(course: CourseData, side: number, startZ: number, totalLen: number, steps: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const halfW = course.preset.riverHalfWidth;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const z = startZ - t * totalLen;
    const cx = course.getCenterX(z);
    const x0 = cx + side * (halfW - 0.65);
    const y0 = -0.25;
    const x1 = cx + side * (halfW + 1.55);
    const y1 = 0.72;
    positions.push(x0, y0, z, x1, y1, z);
  }

  for (let i = 0; i < steps; i++) {
    const a = i * 2;
    const b = (i + 1) * 2;
    if (side === 1) {
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    } else {
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
