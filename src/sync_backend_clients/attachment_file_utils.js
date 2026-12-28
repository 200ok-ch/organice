export const attachmentPathWithSuffix = (path, suffix) => {
  const directoryAndSeparator = path.substring(0, path.lastIndexOf('/') + 1);
  const filename = path.substring(path.lastIndexOf('/') + 1);
  const extensionIndex = filename.lastIndexOf('.');
  const extension = extensionIndex > 0 ? filename.substring(extensionIndex) : '';
  const basename = extension ? filename.substring(0, extensionIndex) : filename;

  return `${directoryAndSeparator}${basename} (${suffix})${extension}`;
};

export const findAvailableAttachmentPath = async (path, fileExists) => {
  for (let suffix = 1; suffix <= 100; suffix += 1) {
    const candidate = suffix === 1 ? path : attachmentPathWithSuffix(path, suffix);
    if (!(await fileExists(candidate))) {
      return candidate;
    }
  }

  throw new Error(`Could not find an available filename for ${path}`);
};

export const blobToArrayBuffer = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(reader.result));
    reader.addEventListener('error', () => reject(reader.error));
    reader.readAsArrayBuffer(blob);
  });

export const blobToBase64 = async (blob) => {
  const bytes = new Uint8Array(await blobToArrayBuffer(blob));
  let binary = '';
  const chunkSize = 0x8000;

  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }

  return btoa(binary);
};
