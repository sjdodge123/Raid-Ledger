import sharp from 'sharp';
import {
  sniffHubMediaImage,
  type HubMediaImageType,
} from '../../hub-media/hub-media.encode';
import type { DiscordAvatarSize } from './discord-avatar.url';

/** Discord avatars are ≤ 1024²; anything larger is refused by sharp. */
export const DISCORD_AVATAR_MAX_INPUT_PIXELS = 1024 * 1024;

const CONTENT_TYPES: ReadonlyArray<[string, HubMediaImageType]> = [
  ['image/png', 'png'],
  ['image/jpeg', 'jpeg'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
];

/** The allow-listed image type a `content-type` header declares, else null. */
export function declaredAvatarType(
  contentType: string,
): HubMediaImageType | null {
  const ct = contentType.trim().toLowerCase();
  const hit = CONTENT_TYPES.find(([prefix]) => ct.startsWith(prefix));
  return hit ? hit[1] : null;
}

/**
 * ROK-2420 D1 — re-encode upstream bytes to webp (sharp drops metadata).
 * The declared content-type must be allow-listed AND agree with the magic
 * bytes; the first frame only; pixel-bomb guarded. Null when anything fails.
 */
export async function encodeDiscordAvatar(
  bytes: Buffer,
  contentType: string,
  size: DiscordAvatarSize,
): Promise<Buffer | null> {
  const declared = declaredAvatarType(contentType);
  if (!declared || sniffHubMediaImage(bytes) !== declared) return null;
  try {
    return await sharp(bytes, {
      limitInputPixels: DISCORD_AVATAR_MAX_INPUT_PIXELS,
      pages: 1,
    })
      .resize(size, size, { fit: 'cover' })
      .webp({ quality: 80 })
      .toBuffer();
  } catch {
    return null;
  }
}
