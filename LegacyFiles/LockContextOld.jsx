// import { createContext, useContext, useState, useEffect } from 'react';
// import { bytesToBase64, base64ToBytes, encryptSeed, decryptSeed } from '../utils/crypto.js';

// const LockContext = createContext(null);

// const STORAGE_KEYS = {
//   hasPassword: "walletHasPassword",
//   passwordSalt: "walletPasswordSalt",
//   passwordHash: "walletPasswordHash",
//   encryptionSalt: "walletEncryptionSalt"
// };

// // Lock the wallet after 5 minutes of inactivity
// const AUTO_LOCK_MS = 5 * 60 * 1000;

// const derivePasswordHash = async(password, salt) => {
//   const encoder = new TextEncoder();

//   const keyMaterial = await crypto.subtle.importKey(
//     "raw",
//     encoder.encode(password),
//     "PBKDF2",
//     false,
//     ["deriveBits"]
//   );

//   const derivedBits = await crypto.subtle.deriveBits(
//     {
//       name: "PBKDF2",
//       salt,
//       iterations: 250_000,
//       hash: "SHA-256"
//     },
//     keyMaterial,
//     256
//   );

//   return bytesToBase64(new Uint8Array(derivedBits));
// }

// const deriveEncryptionKey = async(password, salt) => {
//   const encoder = new TextEncoder();
  
//   const keyMaterial = await crypto.subtle.importKey(
//     "raw",
//     encoder.encode(password),
//     "PBKDF2",
//     false,
//     ["deriveKey"]
//   );

//   const encryptionKey = await crypto.subtle.deriveKey(
//     {
//       name: "PBKDF2",
//       salt,
//       iterations: 250_000,
//       hash: "SHA-256"
//     },
//     keyMaterial,
//     {
//       name: "AES-GCM",
//       length: 256
//     },
//     false,
//     ["encrypt", "decrypt"]
//   );

//   return encryptionKey;
// }

// const LockProvider = ({ children }) => {
//   const [isLocked, setIsLocked] = useState(
//     localStorage.getItem(STORAGE_KEYS.hasPassword) === "true"
//   );
//   const [hasPassword, setHasPassword] = useState(
//     localStorage.getItem(STORAGE_KEYS.hasPassword) === "true"
//   );

//   const [encryptionKey,setEncryptionKey] = useState(null);
  
// // const testSeedEncryption = async() => {
// //   if (!encryptionKey) {
// //     console.log("No encryption key available");
// //     return;
// //   }

// //   const testSeed = "AdmiralThongclapper123TestSeed";

// //   const encrypted = await encryptSeed(
// //     testSeed,
// //     encryptionKey
// //   );

// //   const decrypted = await decryptSeed(
// //     encrypted,
// //     encryptionKey
// //   );

// //   console.log("Encryption test passed:", decrypted === testSeed);
// // }

//   const lockWallet = () => {
//     setEncryptionKey(null);
//     setIsLocked(true);
//   };

//   const unlockWallet = async(password) => {
//     const isValid = await verifyPassword(password);

//     if (!isValid) return false;

//     const storedSalt = localStorage.getItem(
//       STORAGE_KEYS.encryptionSalt
//     );

//     if (!storedSalt) return false;

//     const salt = base64ToBytes(storedSalt);

//     const key = await deriveEncryptionKey(password,salt);

//     setEncryptionKey(key);
//     setIsLocked(false);

//     return true;
//   };

//   const createPassword = async(password) => {
//     if (password.length < 8) {
//       throw new Error("Password must have at least 8 characters");
//     }

//     const salt = crypto.getRandomValues(new Uint8Array(16));
//     const passwordHash = await derivePasswordHash(password, salt);
//     const encryptionSalt = crypto.getRandomValues(new Uint8Array(16));
//     const key = await deriveEncryptionKey(password,encryptionSalt);

//     localStorage.setItem(STORAGE_KEYS.hasPassword, "true");
//     localStorage.setItem(STORAGE_KEYS.passwordSalt, bytesToBase64(salt));
//     localStorage.setItem(STORAGE_KEYS.passwordHash, passwordHash);
//     localStorage.setItem(STORAGE_KEYS.encryptionSalt, bytesToBase64(encryptionSalt))

//     setEncryptionKey(key);
//     console.log("Encryption key created is:", !!key);
//     setHasPassword(true);
//     setIsLocked(false);
//   };

//   const verifyPassword = async(password) => {
//     const storedSalt = localStorage.getItem(STORAGE_KEYS.passwordSalt);
//     const storedHash = localStorage.getItem(STORAGE_KEYS.passwordHash);

//     if (!storedSalt || !storedHash) {
//       return false;
//     }

//     const saltBytes = base64ToBytes(storedSalt);
//     const passwordHash = await derivePasswordHash(password, saltBytes);

//     return passwordHash === storedHash;
//   };

//   // const testEncryptionRoundTrip = async() => {
//   //   const password = "AdmiralThongclapper123TestSeed";
//   //   const testSecret = "test-secret";
//   //   const salt = crypto.getRandomValues(new Uint8Array(16));
//   //   const key = await deriveEncryptionKey(password, salt);
//   //   const encrypted = await encryptSeed(testSecret,key);
//   //   const decrypted = await decryptSeed(encrypted,key);

//   //   console.log("Original:", testSecret);
//   //   console.log("Encrypted:", encrypted);
//   //   console.log("Decrypted:", decrypted);
//   // }

//   useEffect(() => {
//     if (!hasPassword || isLocked) {
//       return;
//     }

//     let timer;

//     const resetTimer = () => {
//       clearTimeout(timer);
    
//       timer = setTimeout(() => {
//         lockWallet();
//       }, AUTO_LOCK_MS);
//     };

//     resetTimer() ;

//     window.addEventListener("mousemove", resetTimer);
//     window.addEventListener("keydown", resetTimer);
//     window.addEventListener("click", resetTimer);
//     window.addEventListener("touchstart", resetTimer);

//     return() => {
//       clearTimeout(timer);

//       window.removeEventListener("mousemove", resetTimer);
//       window.removeEventListener("keydown", resetTimer);
//       window.removeEventListener("click", resetTimer);
//       window.removeEventListener("touchstart", resetTimer);
//     };
//   }, [hasPassword, isLocked]);

//   return (
//     <LockContext.Provider
//       value = {{
//         isLocked,
//         hasPassword,
//         createPassword,
//         verifyPassword,
//         lockWallet,
//         unlockWallet,
//         encryptionKey
//       }}
//     >
//       {children}
//     </LockContext.Provider>
//   );
// };

// const useLock = () => {
//   const context = useContext(LockContext);

//   if (!context) {
//     throw new Error("useLock must be used inside LockProvider");
//   }

//   return context;
// };

// export { LockProvider, useLock };