// Takes the pictures for the menu from the running game: every aircraft as a large
// picture and from the side, and the ground of every map as plain heights.
//
//   npm run dev
//   node tools/portraits/render.mjs /tmp/portraits        (needs Playwright and Chromium)
//   python3 tools/portraits/finish.py /tmp/portraits      (needs Pillow and NumPy)
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const [target = 'portraits', address = 'http://127.0.0.1:5173/'] = process.argv.slice(2);
mkdirSync(target, { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
page.on('pageerror', (error) => console.error(error.message));
await page.goto(address);
await page.waitForFunction(() => window.app);

const models = await page.evaluate(async () => {
  const { models } = window.app.renderer;
  // The same copy of three.js as the game, or its materials would not work.
  const source = await (await fetch('/src/presentation/rendering/GameRenderer.ts')).text();
  const THREE = await import(source.match(/"(\/node_modules\/\.vite\/deps\/three\.js[^"]*)"/)[1]);
  const { shadeUniforms } = await import('/src/presentation/rendering/Shade.ts');
  const { PLAYER_MODELS } = await import('/src/domain/aircraft/AircraftSpec.ts');
  shadeUniforms.uShade.value.set(1, 1, 0, 0);

  const width = 2000;
  const height = 1100;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(width, height, false);
  renderer.setClearColor(0, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;

  // A small sky to be reflected: warm at the horizon, blue above, with a sun.
  const sky = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 v; void main() { v = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 v;
      void main() {
        vec3 c = mix(vec3(.25, .22, .2), vec3(1.1, .95, .8), smoothstep(-.15, .05, v.y));
        c = mix(c, vec3(.25, .45, .8), smoothstep(.0, .6, v.y));
        c += vec3(6., 5., 3.8) * pow(max(dot(v, normalize(vec3(-.6, .7, .5))), 0.), 60.);
        gl_FragColor = vec4(c, 1.);
      }`,
  });
  const surroundings = new THREE.Scene();
  surroundings.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), sky));
  const environment = new THREE.PMREMGenerator(renderer).fromScene(surroundings, 0.02).texture;

  window.portrait = (model, [yaw, pitch, roll], angle, room, depth) => {
    const scene = new THREE.Scene();
    scene.environment = environment;
    scene.environmentIntensity = 0.75;
    const sun = new THREE.DirectionalLight('#fff0d8', 3.6);
    sun.position.set(-18, 24, 16);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 70 });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
    const rim = new THREE.DirectionalLight('#9fd0ff', 1.6);
    rim.position.set(20, 6, -18);
    const aircraft = new THREE.Group();
    aircraft.add(models.create(model));
    aircraft.traverse((part) => {
      part.castShadow = part.receiveShadow = part.isMesh === true;
    });
    aircraft.rotation.set(pitch, yaw, roll, 'YXZ');
    scene.add(sun, rim, new THREE.HemisphereLight('#bcd6ff', '#6b5a48', 0.9), aircraft);
    aircraft.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(aircraft);
    const middle = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const ratio = width / height;
    const distance = (Math.max(size.y * ratio, size.x) / 2 / Math.tan((angle * Math.PI) / 360) / ratio) * room + size.z * depth;
    const camera = new THREE.PerspectiveCamera(angle, ratio, 0.1, 300);
    camera.position.set(middle.x, middle.y + distance * 0.15, middle.z + distance);
    camera.lookAt(middle);
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL('image/png');
  };
  return PLAYER_MODELS;
});

const save = (name, url) => writeFileSync(`${target}/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
for (const model of models) {
  // A wide lens and a bank towards the viewer make it look close and fast.
  save(`hero-${model}`, await page.evaluate((m) => window.portrait(m, [2.62, -0.1, 0.42], 42, 0.84, 0.3), model));
  save(`side-${model}`, await page.evaluate((m) => window.portrait(m, [Math.PI / 2 + 1e-3, 0, 0], 8, 1.15, 0.5), model));
}

const maps = await page.evaluate(async () => {
  const { Terrain } = await import('/src/domain/world/Terrain.ts');
  const { WORLD_MAPS } = await import('/src/domain/world/maps/index.ts');
  return Object.fromEntries(
    Object.entries(WORLD_MAPS).map(([id, map]) => {
      const { heights, segments, buildings, spires, balloons } = new Terrain(map);
      return [id, { points: segments + 1, heights: Array.from(heights, (h) => Math.round(h * 10) / 10), buildings: buildings.map(({ x, z, width, depth }) => [x, z, Math.max(width, depth)]), spires: spires.map(({ x, z, radius }) => [x, z, radius]), balloons: balloons.map(({ x, z }) => [x, z]), runway: [map.runway.x, map.runway.z, map.runway.yaw] }];
    }),
  );
});
writeFileSync(`${target}/maps.json`, JSON.stringify(maps));
await browser.close();
