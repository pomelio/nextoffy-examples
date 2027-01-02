// The stage of the meeting the owner is in: a picture to look at, or a clip.

import { clipToMp4 } from "./clip.mjs";
import { tool } from "./tool.mjs";

const guide = `For a question about what can be seen, call view_stage before answering. Identify a landmark only when the image supports it.`;

/** `room()` finds the media channel or throws; `upload` makes a file for the card. */
export function stageTools({ room, upload }) {
  return {
    guide,
    tools: [
      tool("view_stage", "Get a fresh image of the current meeting stage to answer a visual question. The image is included in the answer card.", {}, [], async () => {
        const image = await (await room()).freshPicture();
        if (!image) throw new Error("No fresh stage image is available.");
        const file = await upload(image, "meeting-stage.jpg", "image/jpeg");
        if (!file) throw new Error("The screenshot could not be uploaded.");
        return { image, attachment: `![Meeting stage](attachment:${file})` };
      }),
      tool("record_stage", "Record a short clip of the current meeting stage and audio when the owner explicitly asks for a video.",
        { seconds: { type: "integer", minimum: 1, maximum: 30 } }, ["seconds"], async ({ seconds }) => {
          if (!Number.isInteger(seconds) || seconds < 1 || seconds > 30) throw new Error("The duration must be 1 to 30 seconds.");
          const clip = await (await room()).recordClip(seconds);
          const bytes = clip && await clipToMp4(clip);
          if (!bytes) throw new Error("No stage video is available.");
          const file = await upload(bytes, "meeting-clip.mp4", "video/mp4");
          if (!file) throw new Error("The video could not be uploaded.");
          return { data: { recorded: true, seconds }, attachment: `![Meeting clip](attachment:${file})` };
        }),
    ],
  };
}
