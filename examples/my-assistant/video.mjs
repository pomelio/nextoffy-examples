// Live H.264 stage frames on the media channel (`nextoffy.media/1`): the
// picture everyone in the meeting sees, which the Cockpit bot gets through its
// owner. The bot only receives video; it never sends any to the meeting.

const STREAM_VIDEO_STAGE = 3;
const KIND_VIDEO = 1;
const VIDEO_HEADER_BYTES = 10;
const MAX_ACCESS_UNIT_BYTES = 1 << 20;

/** Return one received Annex B stage frame, or null for another media type. */
export function parseVideoFrame(data) {
  const frame = Buffer.isBuffer(data) ? data : Buffer.from(data ?? []);
  if (
    frame.length <= VIDEO_HEADER_BYTES ||
    frame.length > VIDEO_HEADER_BYTES + MAX_ACCESS_UNIT_BYTES ||
    frame[0] !== STREAM_VIDEO_STAGE ||
    frame[1] !== KIND_VIDEO
  ) {
    return null;
  }
  return {
    sequence: frame.readUInt32BE(2),
    timestamp90k: frame.readUInt32BE(6),
    accessUnit: frame.subarray(VIDEO_HEADER_BYTES),
  };
}
