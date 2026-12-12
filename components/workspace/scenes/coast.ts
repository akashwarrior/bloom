import { blue, white, height, type Scene, type Pen } from "./paint";

function lighthouse(p: Pen, x: number, base: number) {
  const { box, dot } = p;
  const ink = "#314f98";
  for (let i = 0; i < 35; i++) {
    const w = 8 - Math.floor(i / 11);
    const red = (i >= 8 && i < 15) || (i >= 24 && i < 31);
    box(x - w, base - i, 2 * w + 1, 1, red ? "#ff6240" : "#fffcef");
    box(x + w - 3, base - i, 4, 1, red ? "#cf4950" : "#bbcffc");
    dot(x - w, base - i, red ? "#ff8752" : "#d9e9ff");
  }
  box(x - 3, base - 6, 4, 7, ink);
  for (const j of [5, 20, 30]) box(x + 1, base - j, 2, 3, ink);
  box(x - 8, base - 35, 17, 2, ink);
  box(x - 7, base - 39, 15, 1, ink);
  for (let i = -7; i <= 7; i += 2) box(x + i, base - 39, 1, 4, ink);
  box(x - 5, base - 44, 11, 9, ink);
  box(x - 4, base - 43, 9, 7, "#ffbd42");
  box(x - 3, base - 43, 4, 6, "#fff9b1");
  box(x + 2, base - 43, 1, 7, ink);
  box(x - 6, base - 45, 13, 1, ink);
  for (let j = 0; j < 5; j++)
    box(x - 6 + j, base - 46 - j, 13 - 2 * j, 1, j ? "#ff7242" : "#f04231");
  box(x, base - 54, 1, 4, ink);
  box(x - 1, base - 54, 3, 2, ink);
}

export const coast: Scene = {
  name: "coast",
  draw(p, f) {
    const { width: w, box, line, rand, cloud, oval } = p;
    const light = Math.round(w * 0.19);
    cloud(-8, 26, 35);
    cloud(w * 0.31, 20, Math.min(41, w * 0.15));
    cloud(w * 0.77, 31, Math.min(53, w * 0.2));
    if (w > 340) {
      cloud(w * 0.54, 37, 31);
      cloud(w * 0.95, 18, 43);
    }
    for (const [x, y] of [
      [w * 0.49, 19],
      [w * 0.43, 30],
      [w * 0.53, 26],
    ]) {
      line(x - 4, y - 2, x, y + 1, "#6894df");
      line(x, y + 1, x + 4, y - 2, "#6894df");
    }
    for (let x = 0; x < w; x++) {
      const h = 60 - 9 * Math.sin(x * 0.044) - 3 * Math.sin(x * 0.134);
      box(x, h, 1, 20, "#d9ecff");
      box(x, 65 - 6 * Math.cos(x * 0.055) - rand(2), 1, 16, "#aedaff");
    }
    const sea = 70;
    box(0, sea, w, height - sea, "#74d6fb");
    for (let x = 0; x < w; x++) {
      box(x, sea + 9 + 2 * Math.sin(x * 0.044) + rand(2), 1, 36, "#45c4ef");
      box(x, sea + 22 + Math.sin(x * 0.08) + rand(3), 1, 26, "#30b0e5");
    }
    for (let i = 0; i < w * 0.95; i++)
      box(
        rand(w),
        sea + rand(43),
        1 + rand(9),
        1,
        [white, "#9eeeff", "#75d7fc", "#38baff"][rand(4)],
      );
    for (let i = 0; i < w / 8; i++)
      box(w * 0.5 + rand(58) - 29, sea + rand(30), 1 + rand(6), 1, white);
    for (let x = Math.floor(w * 0.72); x < w; x++) {
      const h = 65 + 12 * Math.cos((x - 0.72 * w) * 0.05);
      if (h > 72) continue;
      box(x, h, 1, 74 - h, "#639fc7");
      box(x, h - 2, 1, 4, "#96dd88");
      box(x, 74, 1, 1, white);
    }
    if (w > 380)
      for (let i = 0; i < 7; i++) {
        const x = w * 0.72 + 47 + i * 6;
        p.house(x, 65 + 12 * Math.cos((x - w * 0.72) * 0.05), 3 + rand(2));
      }
    for (let x = 0; x < w; x++) {
      const t = x / w;
      if (t > 0.36 && t < 0.81) continue;
      const y = Math.round(
        t < 0.36
          ? 67 + 1.9 * Math.cos(x * 0.073) + 22 * Math.pow(t / 0.36, 6)
          : 71 + 26 * Math.pow((1 - t) / 0.19, 4) + 6 * Math.cos(x * 0.048),
      );
      const ledge = 93 + 3 * Math.sin(x * 0.13) + rand(4);
      f.box(x, y, 1, Math.max(1, ledge - y), "#4175aa");
      f.box(
        x,
        y,
        1,
        Math.max(1, ledge - y - 4 - rand(5)),
        Math.cos(x * 0.4) > 0 ? "#7b9fd2" : "#6492bb",
      );
      f.grass(x, y - 5, 9);
      f.box(x, ledge, rand(4) + 1, 1, "#c3faff");
    }
    for (let i = 0; i < w / 12; i++) {
      const x = rand(w);
      if ((x > light - 12 && x < light + 16) || (x > w * 0.265 && x < w * 0.89))
        continue;
      const y = x < w / 2 ? 65 : 75;
      f.oval(x, y - 6, 4, 6, "#188781");
      f.oval(x - 1, y - 8, 4, 5, "#5dc359");
      f.oval(x - 2, y - 10, 2, 2, "#c2ef6d");
    }
    f.house(light + 15, 68, 7);
    lighthouse(f, light, 66);
    if (w > 290) f.house(light - 19, 66, 5);
    for (let i = 0; i < 15; i++) {
      const x = w * 0.345 + rand(18) - 9,
        y = 86 + rand(9);
      oval(x, y, 2 + rand(3), 2, "#467bad");
      box(x - 2, y - 2, 3, 1, "#92bcdc");
    }
    for (let x = 0; x < w; x++) {
      const y =
        height -
        24 +
        Math.floor(
          34 * Math.sin((x / w) * Math.PI) ** 2 + 4 * Math.sin(x * 0.052),
        );
      if (y < height) f.grass(x, y, height - y);
    }
    f.bud(w * 0.084, 103);
    f.bud(w * 0.91, 100, "#ff7443");
    if (w > 370) {
      f.bud(w * 0.084 + 17, 101, "#ff7545");
      f.bud(w * 0.91 - 19, 102);
    }
  },
  sprite: {
    left: 61,
    top: 42,
    width: 49,
    height: 42,
    draw({ box, line }) {
      const navy = "#245998";
      box(21, 1, 1, 35, navy);
      box(22, 1, 7, 3, "#ff653b");
      for (let i = 0; i < 27; i++) {
        const run = Math.floor((i / 26) ** 1.2 * 19);
        box(23, 6 + i, run + 1, 1, white);
        if (run > 5) box(23 + run - 2, 6 + i, 3, 1, "#c6dcff");
        const half = Math.floor(i * 0.55);
        box(20 - half, 6 + i, half, 1, i < 8 ? white : blue);
      }
      line(8, 32, 20, 6, "#799de6");
      box(10, 34, 28, 2, white);
      box(4, 35, 40, 2, "#ff8245");
      box(7, 37, 34, 2, navy);
      box(10, 39, 27, 1, navy);
      box(1, 40, 40, 1, white);
      box(37, 41, 11, 1, "#c4faff");
    },
  },
};
