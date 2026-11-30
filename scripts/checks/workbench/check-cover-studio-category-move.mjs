import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { updateProjectCategory } from '../../../portfolio-workbench/project-categories.mjs';

const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cover-studio-category-'));
const root = await fs.realpath(temporaryRoot);
const json = async (relative, value) => {
  const file = path.join(root, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n');
};
const read = relative => fs.readFile(path.join(root, relative), 'utf8').then(JSON.parse);
const asset = async (base, relative, value) => {
  const file = path.join(root, base, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, value);
};
const exists = relative => fs.access(path.isAbsolute(relative) ? relative : path.join(root, relative))
  .then(() => true, () => false);

try {
  const work = {
    id: '21', category: 'commercial', localVideoPath: 'AI Commercials/Science Demo.mp4',
    coverFile: 'commercial/Science Demo.webp',
    variants: [{ id: 'b', localVideoPath: 'AI Commercials/Science Demo B.mp4', posterFile: 'commercial/Science Demo B.webp' }],
  };
  await json('src/data/auto-projects.json', [work]);
  await json('src/data/local-video-paths.json', {});
  await json('src/data/project-cover-overrides.json', {});
  await json('src/data/project-video-metadata.json', { '21': { playerPoster: 'commercial/Science Demo Main.webp' } });
  await json('src/data/legacy-video-variants.json', {});
  await json('src/data/project-category-overrides.json', {});
  await asset('assets/videos/works', work.localVideoPath, 'main-video');
  await asset('assets/images/project-covers', work.coverFile, 'cover');
  await asset('assets/images/player-posters', 'commercial/Science Demo Main.webp', 'main-poster');
  for (const variant of work.variants) {
    await asset('assets/videos/works', variant.localVideoPath, 'variant-video');
    await asset('assets/images/player-posters', variant.posterFile, 'variant-poster');
  }

  const first = await updateProjectCategory({
    projectRoot: root, workspace: path.join(root, '.cover-studio'), id: '21',
    category: 'visual', expectedCategory: 'commercial', confirmed: true,
    projects: [{ id: '21', category: 'commercial' }],
  });
  assert.equal(first.changed, true);
  assert.equal((await read('src/data/auto-projects.json'))[0].category, 'visual');
  assert.equal((await read('src/data/auto-projects.json'))[0].localVideoPath, 'AI Visual Experiments/Science Demo.mp4');
  assert.equal((await read('src/data/auto-projects.json'))[0].variants[0].posterFile, 'visual/Science Demo B.webp');
  assert.equal((await read('src/data/project-video-metadata.json'))['21'].playerPoster, 'visual/Science Demo Main.webp');
  for (const relative of [
    'assets/videos/works/AI Visual Experiments/Science Demo.mp4',
    'assets/videos/works/AI Visual Experiments/Science Demo B.mp4',
    'assets/images/project-covers/visual/Science Demo.webp',
    'assets/images/player-posters/visual/Science Demo Main.webp',
    'assets/images/player-posters/visual/Science Demo B.webp',
    first.revision,
  ]) assert.equal(await exists(relative), true, `expected ${relative}`);
  assert.equal(await exists('assets/videos/works/AI Commercials/Science Demo.mp4'), false);

  const legacy = {
    id: '05', category: 'short-film', localVideoPath: 'AI Short Flims/Old Demo.mp4',
    coverFile: 'short-film/Old Demo.webp',
  };
  await json('src/data/auto-projects.json', []);
  await json('src/data/local-video-paths.json', { '05': legacy.localVideoPath });
  await json('src/data/project-cover-overrides.json', { '05': legacy.coverFile });
  await json('src/data/project-video-metadata.json', { '05': { playerPoster: 'short-film/Old Demo.webp' } });
  await json('src/data/legacy-video-variants.json', { '05': [{
    id: 'b', localVideoPath: 'AI Short Flims/Old Demo B.mp4', posterFile: 'short-film/Old Demo B.webp',
  }] });
  await json('src/data/project-category-overrides.json', {});
  await asset('assets/videos/works', legacy.localVideoPath, 'legacy-main');
  await asset('assets/images/project-covers', legacy.coverFile, 'legacy-cover');
  await asset('assets/images/player-posters', legacy.coverFile, 'legacy-poster');
  await asset('assets/videos/works', 'AI Short Flims/Old Demo B.mp4', 'legacy-b');
  await asset('assets/images/player-posters', 'short-film/Old Demo B.webp', 'legacy-b-poster');
  await updateProjectCategory({
    projectRoot: root, workspace: path.join(root, '.cover-studio'), id: '05',
    category: 'visual', expectedCategory: 'short-film', confirmed: true,
    projects: [{ id: '05', category: 'short-film' }],
  });
  assert.equal((await read('src/data/project-category-overrides.json'))['05'], 'visual');
  assert.equal((await read('src/data/local-video-paths.json'))['05'], 'AI Visual Experiments/Old Demo.mp4');
  assert.equal((await read('src/data/legacy-video-variants.json'))['05'][0].localVideoPath,
    'AI Visual Experiments/Old Demo B.mp4');
  assert.equal((await read('src/data/project-cover-overrides.json'))['05'], 'visual/Old Demo.webp');
  console.log('CATEGORY_MOVE_OK new and original works, main and added versions, cover/posters, revision log');
} finally {
  await fs.rm(temporaryRoot, { recursive: true, force: true });
}
