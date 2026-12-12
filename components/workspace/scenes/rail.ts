import { blue, white, height, type Scene, type Pen } from "./paint";

function cherry(p: Pen, x: number, y: number, r: number) {
  const { box, line, oval, rand } = p;
  const trunk = "#815b78";
  box(x - 2, y - r * 2, 4, r * 2 + 3, trunk);
  box(x - 1, y - r * 2, 1, r * 2 + 3, "#be7877");
  for (let k = -1; k <= 1; k += 2) {
    for (let i = 0; i < 3; i++)
      line(x, y - r * 0.4 + i, x + k * r * 0.8, y - r * 1.4 + i, trunk);
  }
  for (const [dx, dy, scale] of [
    [0, 0, 1],
    [-0.87, 0, 0.62],
    [0.84, -0.14, 0.76],
    [-0.65, -0.7, 0.73],
    [0.24, -0.78, 0.86],
    [0.6, 0.16, 0.51],
  ]) {
    const a = Math.round(x + dx * r),
      b = Math.round(y - r * (1.55 - dy)),
      s = Math.round(scale * r);
    oval(a, b, s, s, "#d56e98");
    oval(a, b - 2, s, s - 1, "#ff94b3");
    oval(a - 1, b - 4, s - 1, s - 2, "#ffb4c7");
    for (let i = 0; i < s * 1.7; i++) {
      const yOffset = rand(s) - s;
      box(
        a + rand(s * 1.35) - s * 0.75,
        b + yOffset - 2,
        1 + rand(3),
        2,
        rand(3) ? "#ffd9db" : white,
      );
    }
    box(a - s, b - 3, 3, 2, "#ffcdde");
  }
}

export const rail: Scene = {
  name: "rail",
  draw(p, f) {
    const { width: w, box, cloud, rand, oval } = p;
    const peak = w * 0.59;
    cloud(w * 0.09, 22, Math.min(48, w * 0.16));
    cloud(w * 0.31, 33, 29);
    cloud(w * 0.82, 18, Math.min(37, w * 0.16));
    if (w > 400) {
      cloud(w * 0.4, 10, 22);
      cloud(w * 0.7, 40, 44);
    }
    for (let x = 0; x < w; x++) {
      const distance = Math.abs(x - peak);
      const ridge = Math.min(
        67,
        12 + Math.floor(56 * (1 - Math.exp(-distance / 58))),
      );
      const distant =
        52 +
        6 * Math.sin(x * 0.071) +
        5 * Math.cos(x * 0.024) +
        2 * Math.sin(x * 0.12);
      box(x, distant, 1, 54, "#d8edff");
      if (ridge < distant + 16) {
        box(x, ridge, 1, 62, x > peak ? "#82b6ef" : "#9bcaff");
        if (Math.floor(distance * 0.35) % 4 === 0)
          box(x, ridge, 1, 32, "#a4d6ff");
        const snow = 6 + Math.sin(x * 0.31) * 4 + rand(4);
        box(x, ridge - 1, 1, snow, "#e1efff");
        box(x, ridge - 1, 1, 2, "#c4dfff");
      }
      box(
        x,
        61 +
          5 * Math.sin(x * 0.071) +
          4 * Math.sin(x * 0.021) +
          2 * Math.sin(x * 0.2),
        1,
        45,
        "#74acce",
      );
      box(x, 76 + 7 * Math.cos(x * 0.04), 1, 44, "#69baaa");
      box(x, 86 + 4 * Math.cos(x * 0.033), 1, 38, "#44998e");
    }
    for (let i = 0; i < w * 0.4; i++)
      oval(rand(w), 82 + rand(17), 3, 4 + rand(7), "#348c86");
    box(0, 95, w, 20, "#75dcff");
    for (let i = 0; i < w * 0.44; i++)
      box(
        rand(w),
        96 + rand(19),
        rand(9) + 2,
        1,
        rand(2) ? "#b2edff" : "#50c1f1",
      );

    // Arches are centered on the valley so the middle span survives on phones.
    for (let x = 0; x < w; x++) {
      const dx = Math.abs(((x + 4000 - Math.round(w / 2) + 20) % 40) - 20);
      const depth = dx >= 16 ? 50 : 23 - Math.round(Math.sqrt(256 - dx * dx));
      box(x, 68, 1, depth + 3, "#49639d");
      box(x, 68, 1, depth, "#a7b8d9");
      box(x, 68, 1, depth - 2, "#e1deeb");
      if (dx > 16) box(x, 68, 1, 45, "#c4c7db");
    }
    box(0, 67, w, 3, "#607499");
    box(0, 70, w, 2, "#fff0cb");
    for (let x = 0; x < w; x += 4) box(x, 66, 2, 1, "#455184");

    for (let x = 0; x < w; x++) {
      const t = Math.min(x, w - x) / w;
      if (t > 0.32) continue;
      const y =
        57 + Math.round(65 * Math.pow(t / 0.32, 2.9) + 3 * Math.sin(x * 0.05));
      if (y < height) f.grass(x, y, height - y);
    }
    for (let j = 0; j < w / 9; j++) {
      const x = rand(w * 0.185),
        a = j % 2 ? x : w - x,
        y = 57 + rand(20);
      f.oval(a, y, 5, 9, "#188a76");
      f.oval(a - 1, y - 3, 4, 7, "#68c65f");
    }
    if (w > 360) {
      f.house(w * 0.14, 63, 7);
      f.house(w * 0.14 - 16, 62, 5);
      f.house(w * 0.9, 59, 9);
      cherry(f, w * 0.06, 72, 17);
      cherry(f, w * 0.96, 72, 19);
    }
    cherry(f, w * 0.18, 77, 14);
    cherry(f, w * 0.83, 74, 16);
    for (let i = 0; i < w * 0.17; i++) {
      const x = rand(w);
      if (x < w * 0.24 || x > w * 0.77)
        f.box(x, 48 + rand(45), 2, 1, "#ffcfdd");
    }
    for (let x = 0; x < w; x++) {
      const y =
        80 +
        Math.floor(
          42 * Math.sin((Math.PI * x) / w) ** 2 + 4 * Math.cos(x * 0.068),
        );
      if (y < height) f.grass(x, y, height - y);
    }
    f.bud(w * 0.1, 99, blue);
    f.bud(w * 0.93, 101, "#9055fa");
    if (w > 355) {
      f.bud(w * 0.1 + 17, 99, "#ff653b");
      f.bud(w * 0.93 - 37, 105, blue);
    }
  },
  sprite: {
    left: 0,
    top: 51,
    width: 155,
    height: 16,
    draw({ box, dot }) {
      for (let car = 0; car < 3; car++) {
        const x = car * 52;
        box(x + 3, 1, 45, 14, "#fcf8e5");
        box(x + 7, 0, 35, 1, "#a2b3d4");
        box(x + 3, 2, 45, 2, "#fe6237");
        box(x + 2, 10, 47, 4, "#f65232");
        box(x + 4, 14, 46, 2, "#2f497b");
        box(x + 15, 0, 9, 1, "#6d849b");
        if (car < 2) box(x + 48, 5, 7, 9, "#4c6386");
        for (let i = 0; i < 6; i++) {
          const win = x + 7 + i * 6;
          box(win, 5, 5, 4, "#265786");
          box(win + 1, 5, 3, 2, "#78b6df");
          dot(win + 3, 7, "#acd4f6");
        }
        box(x + 37, 4, 7, 10, "#ec5026");
        box(x + 38, 5, 5, 5, "#304d75");
      }
      for (let i = 0; i < 4; i++)
        box(3 - i, 2 + i * 2, 4 + i, 12 - i * 2, "#ff5b2d");
      box(1, 6, 5, 4, "#224c85");
      box(0, 11, 3, 2, "#fff7b2");
      box(0, 14, 8, 1, "#425880");
    },
  },
};
