export async function cropPdfImage(
  src: string,
  top: number,
  bottom: number,
  left = 0,
  right = 1000,
) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const canvas = document.createElement("canvas");
  const start = Math.floor((top * img.naturalHeight) / 1000),
    end = Math.ceil((bottom * img.naturalHeight) / 1000);
  const startX = Math.floor((left * img.naturalWidth) / 1000);
  canvas.width = Math.max(
    1,
    Math.ceil((right * img.naturalWidth) / 1000) - startX,
  );
  canvas.height = Math.max(1, end - start);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("无法生成题图。");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(
    img,
    startX,
    start,
    canvas.width,
    canvas.height,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return canvas.toDataURL("image/jpeg", 0.94);
}
