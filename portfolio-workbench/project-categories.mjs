import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { CATEGORY_IDS } from './project-titles.mjs';

const FOLDERS = Object.freeze({
  commercial: 'AI Commercials',
  'short-film': 'AI Short Flims',
  social: 'AI Overseas Product Ads',
  visual: 'AI Visual Experiments',
});
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const json = value => JSON.stringify(value, null, 2) + '\n';
const read = file => fs.readFile(file, 'utf8').then(JSON.parse);

async function atomicJSON(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, json(value), { flag: 'wx' });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

function nextPath(relative, category, type) {
  const value = String(relative || '');
  const parts = value.split('/');
  const folder = type === 'video' ? FOLDERS[category] : category;
  const validFolders = type === 'video' ? Object.values(FOLDERS) : CATEGORY_IDS;
  const extension = type === 'video' ? '.mp4' : '.webp';
  if (parts.length !== 2 || !validFolders.includes(parts[0]) || !parts[1].endsWith(extension) ||
      parts[1].startsWith('.') || parts[1].includes('..') || parts[1].includes('\\')) {
    throw fail(`作品素材路径异常，无法移动分类：${value}`, 422);
  }
  return `${folder}/${parts[1]}`;
}

async function checkMoves(root, moves) {
  const destinations = new Set();
  for (const move of moves) {
    const base = move.type === 'video' ? 'assets/videos/works' :
      move.type === 'cover' ? 'assets/images/project-covers' : 'assets/images/player-posters';
    const src = path.join(root, base, move.before);
    const dest = path.join(root, base, move.after);
    if (destinations.has(dest)) throw fail(`作品素材目标路径重复：${move.after}`, 409);
    destinations.add(dest);
    const stat = await fs.lstat(src).catch(error => {
      if (error.code === 'ENOENT') throw fail(`找不到本地素材：${move.before}`, 404);
      throw error;
    });
    if (!stat.isFile() || stat.size === 0 || await fs.realpath(src) !== src)
      throw fail(`本地素材不是可安全移动的普通文件：${move.before}`, 422);
    if (src !== dest) {
      try {
        await fs.lstat(dest);
        throw fail(`目标分类中已有同名素材：${move.after}`, 409);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    move.src = src;
    move.dest = dest;
  }
}

/** Move one work and every local video/artwork reference as one recoverable transaction. */
export async function updateProjectCategory({
  projectRoot, workspace, id, category, expectedCategory, confirmed, projects,
}) {
  if (confirmed !== true) throw fail('请先确认移动作品分类。');
  id = String(id || '');
  if (!/^\d{2,}$/.test(id)) throw fail('作品编号不合法。');
  if (!CATEGORY_IDS.includes(category)) throw fail('请选择有效的作品分类。');
  const project = projects.find(item => item.id === id);
  if (!project) throw fail('作品不存在或已归档。', 404);
  if (!CATEGORY_IDS.includes(project.category)) throw fail('当前作品分类无效。', 422);
  if (project.category !== expectedCategory) throw fail('作品分类已被其他操作更新，请刷新后重试。', 409);
  if (project.category === category) return { id, category, changed: false, files: [] };

  const dataDir = path.join(projectRoot, 'src/data');
  const files = {
    auto: path.join(dataDir, 'auto-projects.json'),
    paths: path.join(dataDir, 'local-video-paths.json'),
    covers: path.join(dataDir, 'project-cover-overrides.json'),
    metadata: path.join(dataDir, 'project-video-metadata.json'),
    legacyVariants: path.join(dataDir, 'legacy-video-variants.json'),
    categoryOverrides: path.join(dataDir, 'project-category-overrides.json'),
  };
  const [autoBefore, pathsBefore, coversBefore, metadataBefore, legacyVariantsBefore,
    categoryOverridesBefore] = await Promise.all([
    read(files.auto), read(files.paths), read(files.covers), read(files.metadata),
    read(files.legacyVariants), read(files.categoryOverrides).catch(error => {
      if (error.code === 'ENOENT') return {};
      throw error;
    }),
  ]);
  const autoNext = structuredClone(autoBefore);
  const pathsNext = { ...pathsBefore };
  const coversNext = { ...coversBefore };
  const metadataNext = structuredClone(metadataBefore);
  const legacyVariantsNext = structuredClone(legacyVariantsBefore);
  const categoryOverridesNext = { ...categoryOverridesBefore };
  const autoProject = autoNext.find(item => item.id === id);
  const moves = [];
  const addMove = (type, before, after) => {
    if (!before) throw fail(`缺少${type === 'video' ? '视频' : type === 'cover' ? '卡片封面' : '播放器海报'}路径，无法移动分类。`, 422);
    const next = nextPath(before, category, type === 'video' ? 'video' : 'image');
    if (moves.some(move => move.before === before && move.type === type)) return next;
    moves.push({ type, before, after: next });
    return next;
  };

  const mainVideo = autoProject?.localVideoPath || pathsBefore[id];
  if (!mainVideo) throw fail('找不到作品的本地视频路径，无法移动分类。', 422);
  const mainVideoNext = addMove('video', mainVideo);
  if (autoProject) autoProject.localVideoPath = mainVideoNext;
  else pathsNext[id] = mainVideoNext;

  const cover = autoProject?.coverFile || coversBefore[id];
  coversNext[id] = addMove('cover', cover);
  if (autoProject) autoProject.coverFile = coversNext[id];

  const metadata = metadataNext[id];
  if (!metadata?.playerPoster) throw fail('找不到主视频海报路径，无法移动分类。', 422);
  metadata.playerPoster = addMove('poster', metadata.playerPoster);

  const variants = autoProject ? (autoProject.variants || []) : (legacyVariantsNext[id] || []);
  for (const variant of variants) {
    if (!variant.localVideoPath || !variant.posterFile) throw fail('视频版本缺少本地视频或海报路径，无法移动分类。', 422);
    variant.localVideoPath = addMove('video', variant.localVideoPath);
    variant.posterFile = addMove('poster', variant.posterFile);
  }

  if (autoProject) autoProject.category = category;
  else categoryOverridesNext[id] = category;
  const changedFiles = [
    [files.auto, autoNext, autoBefore, Boolean(autoProject)],
    [files.paths, pathsNext, pathsBefore, !autoProject],
    [files.covers, coversNext, coversBefore, true],
    [files.metadata, metadataNext, metadataBefore, true],
    [files.legacyVariants, legacyVariantsNext, legacyVariantsBefore, !autoProject && variants.length > 0],
    [files.categoryOverrides, categoryOverridesNext, categoryOverridesBefore, !autoProject],
  ].filter(([, , , changed]) => changed);
  await checkMoves(projectRoot, moves);

  const revisionId = randomUUID();
  const revision = path.join(workspace, 'project-revisions', `category-${id}-${revisionId}.json`);
  await fs.mkdir(path.dirname(revision), { recursive: true });
  await fs.writeFile(revision, json({
    at: new Date().toISOString(), action: 'move-project-category', id,
    before: project.category, after: category,
    files: moves.map(({ type, before, after }) => ({ type, before, after })),
    dataBefore: Object.fromEntries(changedFiles.map(([file, value]) => [path.basename(file), value])),
  }), { flag: 'wx' });

  const moved = [];
  const written = [];
  try {
    for (const move of moves) {
      if (move.src === move.dest) continue;
      await fs.mkdir(path.dirname(move.dest), { recursive: true });
      await fs.rename(move.src, move.dest);
      moved.push(move);
    }
    for (const [file, next] of changedFiles) {
      const previous = await read(file).catch(error => error.code === 'ENOENT' ? {} : Promise.reject(error));
      await atomicJSON(file, next);
      written.push([file, previous]);
    }
  } catch (error) {
    for (const [file, previous] of written.reverse()) await atomicJSON(file, previous);
    for (const move of moved.reverse()) {
      await fs.mkdir(path.dirname(move.src), { recursive: true });
      await fs.rename(move.dest, move.src);
    }
    throw error;
  }
  return { id, category, changed: true, files: moves.map(({ type, before, after }) => ({ type, before, after })), revision };
}
