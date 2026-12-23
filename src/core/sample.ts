// The first-run demo project「雨夜灯塔」: a complete mini short already laid out on the canvas,
// so a brand-new user opens real content instead of an empty project — script blocks, six shots,
// a 设定库 with two characters and one location, and a 创作台 card. No assets: nothing on disk.
import {
  createBlock,
  createCharacter,
  createLocation,
  createProject,
  createScene,
  createShot,
  defaultSettings,
} from './defaults';
import { boardNode, characterNode, consoleNode, locationNode, sceneNode } from './layout';
import type { Project, Scene, Shot } from './types';

export function createSampleProject(): Project {
  const project = createProject('雨夜灯塔');
  const episode = project.episodes[0];
  project.logline = '暴雨夜，少女小满追着一封信登上南港码头的老灯塔，替外婆接过了那盏不能灭的灯。';
  project.genre = '奇幻 / 治愈';
  project.format = '短片';
  project.settings = defaultSettings(); // 单镜 5 秒，目标 60 秒
  // drop the empty starter scene and canvas, we build our own
  project.scenes = {};
  episode.title = '第 1 集';
  episode.hook = '灯束照亮的雨幕里，一艘十年前沉没的渔船正缓缓靠岸。';
  episode.scenes = [];
  episode.layout.nodes = {};

  // ---- 设定库 ---------------------------------------------------------------
  const xiaoman = createCharacter({
    name: '小满',
    look: '十六岁少女，齐肩黑色短发，刘海别一枚月牙形发卡，圆脸，眼睛亮',
    wardrobe: '黄色雨衣，白色帆布鞋，斜挎一个洗旧的帆布包',
    personality: '倔强又心软，嘴上不服输，认定的事就做到底',
    voice: '清亮的少女音，语速偏快，尾音上扬',
  });
  const lao = createCharacter({
    name: '老陈',
    aliases: ['陈伯'],
    look: '六十岁上下，花白短发，脸上的皱纹像船缆，背微微驼',
    wardrobe: '深蓝粗布褂子，黑色胶靴，手里常提一盏黄铜风灯',
    personality: '沉默寡言，外冷内热，答应的事从不过夜',
    voice: '低沉沙哑，语速慢，句尾常有停顿',
  });
  const dock = createLocation({
    name: '南港码头',
    look: '渔船与缆绳挤满的旧码头，木跳板湿滑，尽头立着一座锈壳老灯塔',
    mood: '潮乎乎的空旷，渔火在浪里明灭，雨夜里只剩风声',
  });
  project.characters[xiaoman.id] = xiaoman;
  project.characters[lao.id] = lao;
  project.locations[dock.id] = dock;

  // ---- scenes + shots --------------------------------------------------------
  const shots: Shot[] = [];
  const addShot = (scene: Scene, extra: Partial<Shot>): Shot => {
    const shot = createShot(scene.id, extra);
    shots.push(shot);
    scene.shots.push(shot.id);
    return shot;
  };

  const s1 = createScene({
    title: '码头',
    setting: '外',
    locationId: dock.id,
    locationText: dock.name,
    time: '黄昏',
    synopsis: '小满雨夜抵达南港码头，循着信上的地址望向老灯塔。',
    cast: [xiaoman.id],
    blocks: [
      createBlock('environment', '黄昏，暴雨将至。南港码头泡在雨里，渔火在浪里明灭。'),
      createBlock('action', '小满跳下渔船，黄色雨衣被海风掀起，她攥紧怀里的信。'),
      createBlock('dialogue', '就是这里……外婆信里写的灯塔。', { speaker: xiaoman.id, aside: '自言自语' }),
      createBlock('sound', '雨点砸在码头上，缆绳吱呀作响，远处传来一声汽笛。'),
      createBlock('action', '灯塔方向亮起一道光束，扫过小满的脸。'),
    ],
  });
  addShot(s1, {
    duration: 5,
    size: '大远景',
    angle: '俯拍',
    movement: '缓慢推近',
    visual: '雨幕中的南港码头，渔船随浪起伏，远处灯塔亮起，光束刺破雨幕',
    dialogue: '雨下了整整七天，南港的船都不敢出海。',
    sfx: '雨声，海浪拍打码头',
    refs: [dock.id],
  });
  addShot(s1, {
    duration: 5,
    size: '中景',
    angle: '平拍',
    movement: '跟拍',
    visual: '小满穿着黄色雨衣走下跳板，抬头看见灯塔下的老人举起风灯',
    dialogue: '就是这里……外婆信里写的灯塔。',
    sfx: '雨声，脚步踩过湿木板',
    refs: [xiaoman.id, lao.id],
  });

  const s2 = createScene({
    title: '值班室',
    setting: '内',
    locationText: '老灯塔',
    time: '夜',
    synopsis: '值班室里老陈慢悠悠点灯，小满说出外婆的名字。',
    cast: [lao.id, xiaoman.id],
    blocks: [
      createBlock('environment', '老灯塔底层的值班室，油灯与仪表挤在木桌上，窗玻璃上全是雨水。'),
      createBlock('action', '小满推门进来，雨水顺着雨衣下摆淌成一线。'),
      createBlock('dialogue', '每年雨季，灯都不能灭。', { speaker: lao.id, aside: '头也不回' }),
      createBlock('action', '老陈把灯芯放进风灯，火光跳了一下，照亮墙上的旧照片。'),
      createBlock('dialogue', '外婆说，你会教我点灯。', { speaker: xiaoman.id }),
      createBlock('sound', '风从门缝里灌进来，灯罩轻轻作响。'),
    ],
  });
  addShot(s2, {
    duration: 5,
    size: '近景',
    angle: '平拍',
    movement: '固定',
    visual: '老陈在值班室给风灯换灯芯，火光映亮他脸上的皱纹',
    dialogue: '每年雨季，灯都不能灭。',
    sfx: '灯芯噼啪，风声拍窗',
    refs: [lao.id],
  });
  addShot(s2, {
    duration: 5,
    size: '特写',
    angle: '俯拍',
    movement: '缓慢推近',
    visual: '小满攥着信纸站在门口，雨水顺着雨衣滴成一线',
    dialogue: '外婆……是你吗？',
    sfx: '门轴吱呀，雨声',
    refs: [xiaoman.id],
  });

  const s3 = createScene({
    title: '塔顶点灯',
    setting: '外',
    locationText: '灯塔顶',
    time: '夜',
    synopsis: '塔顶风灯亮起，小满接过灯，灯亮着就有人回家。',
    cast: [xiaoman.id, lao.id],
    blocks: [
      createBlock('action', '两人沿着旋转铁梯爬上塔顶，海风扑面。'),
      createBlock('music', '弦乐轻轻进入，钢琴独奏'),
      createBlock('dialogue', '原来灯亮着，就有人回家。', { speaker: xiaoman.id }),
      createBlock('super', '雨夜灯塔'),
      createBlock('transition', '淡出'),
    ],
  });
  addShot(s3, {
    duration: 5,
    size: '全景',
    angle: '仰拍',
    movement: '环绕',
    visual: '两人并肩站在塔顶，灯束扫过海面，照亮归航的渔船',
    dialogue: '原来灯亮着，就有人回家。',
    sfx: '风声，海浪',
    music: '弦乐轻轻进入',
    refs: [xiaoman.id, lao.id],
  });
  addShot(s3, {
    duration: 5,
    size: '大远景',
    angle: '俯拍',
    movement: '缓慢拉远',
    visual: '灯塔光束在雨夜里旋转，码头渔火点点，浮现片名字卡',
    dialogue: '灯亮着，回家的人就不迷路。',
    sfx: '雨声渐弱',
    music: '钢琴主题渐渐收住',
    transition: '淡出',
    refs: [dock.id],
  });

  for (const scene of [s1, s2, s3]) {
    project.scenes[scene.id] = scene;
    episode.scenes.push(scene.id);
  }
  for (const shot of shots) project.shots[shot.id] = shot;

  // ---- canvas ---------------------------------------------------------------
  // three same-width scene columns, each with its storyboard card directly underneath (400 px,
  // same width as the scene card); the bible row sits below the boards
  episode.layout.nodes = {
    [sceneNode(s1.id)]: { x: 60, y: 40, w: 400 },
    [sceneNode(s2.id)]: { x: 540, y: 40, w: 400 },
    [sceneNode(s3.id)]: { x: 1020, y: 40, w: 400 },
    [boardNode(s1.id)]: { x: 60, y: 620, w: 400 },
    [boardNode(s2.id)]: { x: 540, y: 620, w: 400 },
    [boardNode(s3.id)]: { x: 1020, y: 620, w: 400 },
    [characterNode(xiaoman.id)]: { x: 60, y: 1000, w: 300 },
    [characterNode(lao.id)]: { x: 440, y: 1000, w: 300 },
    [locationNode(dock.id)]: { x: 800, y: 1000, w: 300 },
    [consoleNode(1)]: { x: 1140, y: 1000, w: 420 },
  };
  return project;
}
