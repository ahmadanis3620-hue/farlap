import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { newId } from '../core/id';
import { deleteActivity } from '../db/activities';
import { addPhoto, deletePhoto, listPhotos, type Photo } from '../db/library';

const FOLDER = 'photos';
const MAX_AT_ONCE = 6;

/** The browser version has no folder of its own to keep photos in, so only the phone apps add them. */
export const canAddPhotos = (): boolean => Platform.OS !== 'web';

/**
 * Where a saved photo is now. The database keeps only the path inside the
 * document folder, because iOS moves that folder when the app is updated.
 */
export const photoUri = (p: Photo): string => new File(Paths.document, p.uri).uri;

const removeFile = (file: File): void => {
  try {
    if (file.exists) file.delete();
  } catch {
    // A leftover file wastes a little space. It must not stop the rest.
  }
};

/**
 * Lets the person pick photos and copies them into the app. Returns how many were added.
 *
 * Photos often contain the exact place where they were taken. The files the
 * picker hands back can still have it: Android copies the photo's metadata onto
 * the re-encoded file, and iOS returns HEIC files unchanged. The base64 output is
 * a fresh JPEG made from the pixels alone on both, so that is what gets saved.
 * This only holds while `quality` is below 1.
 */
export async function pickPhotos(activityId: string): Promise<number> {
  if (!canAddPhotos()) throw new Error('Photos can be added in the phone app.');
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: MAX_AT_ONCE,
    exif: false, base64: true, quality: 0.8,
  });
  if (picked.canceled) return 0;

  const folder = new Directory(Paths.document, FOLDER);
  if (!folder.exists) folder.create({ intermediates: true });
  let added = 0;
  for (const asset of picked.assets) {
    // The picker's own copy may still have the location in it.
    removeFile(new File(asset.uri));
    if (!asset.base64) continue;
    const path = `${FOLDER}/${newId()}.jpg`;
    const file = new File(Paths.document, path);
    try {
      await file.write(asset.base64, { encoding: 'base64' });
      await addPhoto(activityId, path);
    } catch (e) {
      removeFile(file);
      throw e;
    }
    added++;
  }
  return added;
}

export async function removePhoto(photo: Photo): Promise<void> {
  await deletePhoto(photo.id);
  removeFile(new File(photoUri(photo)));
}

/** Deletes an activity together with its photo files. */
export async function removeActivity(id: string): Promise<void> {
  const photos = await listPhotos(id);
  await deleteActivity(id);
  for (const p of photos) removeFile(new File(photoUri(p)));
}
