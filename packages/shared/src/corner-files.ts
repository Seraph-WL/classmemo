const formats = {
  pdf: ['pdf'],
  text: ['txt', 'md', 'docx'],
  image: ['png', 'jpg', 'jpeg', 'webp'],
  audio: ['mp3', 'm4a', 'wav', 'aac', 'ogg', 'flac'],
} as const;
export type CornerFileFormat = keyof typeof formats;
export const cornerExtensions = Object.values(formats).flat();

export function cornerFileFormat(name: string): CornerFileFormat | undefined {
  const extension = /\.([^.]+)$/.exec(name)?.[1].toLowerCase();
  return (Object.keys(formats) as CornerFileFormat[]).find(kind =>
    formats[kind].some(supported => supported === extension));
}
