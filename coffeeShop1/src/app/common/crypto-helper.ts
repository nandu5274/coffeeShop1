let cryptoModulePromise: Promise<typeof import('crypto-js')> | null = null;

async function getCryptoJs(): Promise<typeof import('crypto-js')> {
  if (!cryptoModulePromise) {
    cryptoModulePromise = import('crypto-js').then((m: any) => m.default || m);
  }
  return cryptoModulePromise;
}

export async function aesEncrypt(plainText: string, secretKey: string): Promise<string> {
  const CryptoJS = await getCryptoJs();
  return CryptoJS.AES.encrypt(plainText, secretKey).toString();
}

export async function aesDecrypt(cipherText: string, secretKey: string): Promise<string> {
  const CryptoJS = await getCryptoJs();
  return CryptoJS.AES.decrypt(cipherText, secretKey).toString(CryptoJS.enc.Utf8);
}

export async function encryptBase64Aes(data: string, secretKey: string): Promise<string> {
  const encryptedData = await aesEncrypt(data, secretKey);
  return btoa(encryptedData);
}

export async function decryptBase64Aes(encryptedData: string, secretKey: string): Promise<string> {
  const base64DecodedData = atob(encryptedData);
  return aesDecrypt(base64DecodedData, secretKey);
}
