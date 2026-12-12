import { blue, white, type Pen, type Scene } from "./paint";

function island(p: Pen, x: number, y: number, r: number, building: boolean) {
  const { rand, box, oval, house, bud } = p;
  for (let i = -r; i <= r; i++) {
    const fraction = 1 - Math.abs(i) / r;
    const depth = Math.round(
      6 + Math.sqrt(fraction) * r * 0.65 + Math.sin(i * 0.56) * 2 + rand(4),
    );
    box(x + i, y, 1, depth, "#4878bf");
    box(x + i, y, 1, depth - 4, i > 0 ? "#808fe0" : "#86b6ea");
    box(x + i, y, 1, depth * 0.53, "#6fbbbc");
    box(x + i, y, 1, 4 + rand(6), "#1a9c78");
    box(x + i, y - 2, 1, 5 + rand(3), "#68c84e");
    box(x + i, y - 2, 1, 2, "#b1e95c");
  }
  oval(x, y - 2, r, 5, "#96de50");
  for (let i = 0; i < r * 0.7; i++) {
    const dx = rand(r * 1.7) - r * 0.84;
    box(
      x + dx,
      y - rand(6),
      1 + rand(2),
      1,
      [white, "#ffe85c", "#69ca48"][rand(3)],
    );
  }
  if (building) {
    for (let i = 0; i < 9; i++) {
      const a = x - r * 0.79 + rand(r * 0.48),
        h = 5 + rand(8);
      box(a, y - h, 2, h, "#357e8e");
      oval(a, y - h, 4, 7, "#0b9279");
      oval(a - 1, y - h - 2, 3, 6, "#64cb58");
      oval(a - 2, y - h - 4, 2, 2, "#a2e448");
    }
    house(x + 2, y - 4, 8);
    box(x + 5, y - 20, 2, 6, "#b54335");
    box(x - 4, y - 11, 3, 3, "#6d91d5");
    bud(x + r * 0.59, y - 2);
    // River lip and a tapering sheet of water below it.
    const lip = Math.round(x - r * 0.25);
    for (let j = 0; j < 55; j++) {
      const width = 8 - Math.floor(j / 9);
      box(lip, j + y, width, 1, j > 30 ? "#cbecff" : "#6cdcff");
      box(lip, j + y, 2, 1, "#bcfaff");
      box(lip + width, j + y, 1, 1, "#48bdfd");
      if (rand(4) === 0) box(lip + 2 + rand(3), j + y, 1, 3, white);
    }
    box(lip - 1, y - 1, 11, 2, white);
  } else bud(x, y - 3, rand(2) ? blue : "#ff6f40");
}

export const sky: Scene = {
  name: "sky",
  draw(p, f) {
    const { width: w, cloud, box, rand, oval } = p;
    const left = Math.round(w * 0.2),
      right = Math.round(w * 0.82);
    cloud(-5, 16, 34);
    cloud(w * 0.24, 23, 21);
    cloud(w * 0.67, 11, 27);
    cloud(w * 0.91, 24, 33);
    for (let x = 0; x < w; x++) {
      const y = 75 + Math.cos(x * 0.043) * 6 + Math.sin(x * 0.11) * 3;
      box(x, y, 1, 50, "#e5f3ff");
    }
    for (let i = 0; i < w * 0.16; i++)
      oval(rand(w), 77 + rand(13), 9 + rand(12), 7 + rand(10), "#e5f3ff");
    if (w > 360) {
      island(p, w * 0.052, 49, 12, false);
      island(p, w * 0.36, 67, 13, false);
      island(p, w * 0.935, 41, 17, false);
      island(p, w * 0.7, 64, 12, false);
    }
    island(p, left, 53, Math.min(34, Math.round(w * 0.139)), true);
    island(p, right, 65, Math.min(25, Math.round(w * 0.094)), false);
    for (let i = 0; i < 16; i++) {
      const x = rand(w),
        y = 31 + rand(36);
      if (
        Math.abs(x - w * 0.5) < 48 ||
        Math.abs(x - left) < 38 ||
        Math.abs(x - right) < 25
      )
        continue;
      box(x - 2, y, 5, 1, "#ffc455");
      box(x, y - 2, 1, 5, "#ffa75a");
    }
    for (let layer = 0; layer < 3; layer++) {
      for (let x = -12; x < w + 15; x += 12 + rand(14)) {
        const y =
          97 +
          layer * 12 +
          rand(8) -
          Math.cos(x * 0.043) * 5 -
          (x < w * 0.09 || x > w * 0.92 ? 14 : 0);
        const r = 12 + rand(14);
        const tone = ["#b4d9ff", "#83baff", "#6297fa"][layer];
        const light = ["#f6faff", "#dcefff", "#a8d2ff"][layer];
        f.oval(x, y, r, r - 4, tone);
        f.oval(x - 2, y - 4, r - 3, r - 6, light);
        f.oval(x - 9, y - 1, r - 6, r - 9, light);
      }
    }
  },
  sprite: {
    width: 75,
    height: 44,
    left: 50,
    top: 16,
    draw({ box, oval, line, dot }) {
      // Cobalt airship, rudder, suspension cables and a little gondola.
      for (let j = 0; j < 11; j++) {
        box(4 + j * 0.3, 4 + j, 8 + j, 1, j < 3 ? "#ffb854" : "#ff7936");
        box(7 - j * 0.3, 20 + j, 18 - j, 1, j > 7 ? "#ffb854" : "#ff7936");
      }
      box(1, 16, 8, 3, "#2146ad");
      box(1, 12, 2, 11, "#ffa031");
      line(25, 28, 32, 36, "#395faa");
      line(55, 28, 48, 36, "#395faa");
      box(30, 35, 20, 5, "#ea6933");
      box(32, 40, 16, 2, "#c35332");
      for (let i = 0; i < 4; i++) box(32 + i * 4, 36, 3, 3, "#ffdd67");
      oval(40, 17, 31, 16, "#193bb5");
      oval(40, 15, 31, 15, blue);
      oval(39, 11, 29, 10, "#3a79ff");
      oval(38, 8, 25, 7, "#639dff");
      box(21, 6, 13, 1, "#acd6ff");
      box(24, 5, 21, 1, "#b9ddff");
      box(28, 4, 14, 1, "#dbf6ff");
      box(6, 16, 12, 4, "#f97736");
      box(6, 16, 12, 1, "#ffbd56");
      box(42, 13, 3, 6, white);
      box(55, 13, 3, 6, white);
      box(45, 20, 2, 2, white);
      box(47, 22, 6, 1, white);
      box(53, 20, 2, 2, white);
      dot(26, 14, white);
      dot(29, 14, white);
    },
  },
};
