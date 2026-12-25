// Draws a glossy body once with bot-avatars (MIT) and returns a picture. Browser only. Its own face is off: BotArt draws the eyes.
import { COLORS, GLASS, type BotColor, type GlassShape } from "./shapes";
import { once } from "./fur";

export const solid = (c: string) => (c in COLORS ? COLORS[c as BotColor][1] : c);
// The picture covers x -25 to 125 and y -35 to 115 in the 100 x 100 box.
export const GLOSS_BOX = { x: -25, y: -35, width: 150, height: 150 };

export const drawGloss = (shape: GlassShape, color: string, color2?: string, px = 320): Promise<string> =>
  once(`gloss ${shape} ${color} ${color2 ?? ""}`, async () => {
    const { drawBotAvatarFrame, restPose, shade } = await import("bot-avatars");
    const { d, back } = GLASS[shape];
    const cv = document.createElement("canvas");
    cv.width = cv.height = px * 1.5;
    const g = cv.getContext("2d")!;
    const pose = { ...restPose("default"), yaw: 0, pitch: 0, roll: 0, x: 0, y: 0, sx: 1, sy: 1 };
    drawBotAvatarFrame(g, px, pose, {
      path: new Path2D(d),
      parts: back.length ? back.map((b) => new Path2D(b)) : undefined,
      partsDepth: 0.7,
      face: "eyes",
      faceX: 50,
      faceY: 50,
      faceScale: 0,
      color: shade(solid(color), 0, 0.12),
      ink: "#fff",
      shading: "plastic",
      vivid: 0.6,
      still: true,
      typeKey: `oh-${shape}`,
      dpr: 1,
      theme: "light",
    });
    if (color2) {
      // The second colour is laid over the light and shadow, then cut to the body again.
      const body = document.createElement("canvas");
      body.width = body.height = cv.width;
      body.getContext("2d")!.drawImage(cv, 0, 0);
      const u = px / 100;
      const mix = g.createLinearGradient(30 * u, 40 * u, 120 * u, 130 * u);
      mix.addColorStop(0.2, solid(color));
      mix.addColorStop(0.8, solid(color2));
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = "color";
      g.fillStyle = mix;
      g.fillRect(0, 0, cv.width, cv.height);
      g.globalCompositeOperation = "destination-in";
      g.drawImage(body, 0, 0);
    }
    return cv.toDataURL("image/png");
  });
