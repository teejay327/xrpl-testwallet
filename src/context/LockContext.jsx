import { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { bytesToBase64, base64ToBytes, deriveEncryptionKey } from '../utils/crypto.js';

const LockContext = createContext(null);

const STORAGE_KEYS = {
  hasPassword: "walletHasPassword",
  passwordSalt: "walletPasswordSalt",
  passwordHash: "walletPasswordHash",
  encryptionSalt: "walletEncryptionSalt"
};

// Lock the wallet after 5 minutes of inactivity
const AUTO_LOCK_MS = 5 * 60 * 1000;

const derivePasswordHash = async(password, salt) => {
  const encoder = new TextEncoder();

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: 250_000,
      hash: "SHA-256"
    },
    keyMaterial,
    256
  );

  return bytesToBase64(new Uint8Array(derivedBits));
}

// Refuse to silently replace even incomplete existing password metadata.
const hasStoredCredentials = () =>
  localStorage.getItem(STORAGE_KEYS.hasPassword) === "true" ||
  [STORAGE_KEYS.passwordSalt, STORAGE_KEYS.passwordHash, STORAGE_KEYS.encryptionSalt]
    .some((key) => localStorage.getItem(key) !== null);

const LockProvider = ({ children }) => {
  const [isLocked, setIsLocked] = useState(hasStoredCredentials);
  const [hasPassword, setHasPassword] = useState(hasStoredCredentials);
  const [encryptionKey, setEncryptionKey] = useState(null);
  const [encryptionSalt, setEncryptionSalt] = useState(null);
  const liveKey = useRef(null);
  const authAttempt = useRef(0);
  const creatingPassword = useRef(false);

  const isKeyCurrent = useCallback((key) =>
    Boolean(key && liveKey.current === key), []);

  const lockWallet = useCallback(() => {
    // Invalidate pending unlocks and in-flight consumers immediately,
    // before React renders the locked screen.
    authAttempt.current += 1;
    liveKey.current = null;
    setEncryptionKey(null);
    setEncryptionSalt(null);
    setIsLocked(hasStoredCredentials());
  }, []);

  const unlockWallet = async (password) => {
    const attempt = ++authAttempt.current;
    try {
      if (!(await verifyPassword(password))) return false;

      const storedSalt = localStorage.getItem(STORAGE_KEYS.encryptionSalt);
      if (!storedSalt) return false;
      const salt = base64ToBytes(storedSalt);
      if (salt.length !== 16) return false;

      const key = await deriveEncryptionKey(password, salt);
      if (attempt !== authAttempt.current) return false;

      liveKey.current = key;
      setEncryptionSalt(storedSalt);
      setEncryptionKey(key);
      setHasPassword(true);
      setIsLocked(false);
      return true;
    } catch {
      return false;
    }
  };

  const createPassword = async (password) => {
    if (typeof password !== "string" || password.length < 8) {
      throw new Error("Password must have at least 8 characters");
    }
    if (creatingPassword.current || hasStoredCredentials()) {
      throw new Error("Password already configured. Unlock your existing wallet.");
    }

    creatingPassword.current = true;
    const attempt = ++authAttempt.current;
    try {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const passwordHash = await derivePasswordHash(password, salt);
      const newSalt = crypto.getRandomValues(new Uint8Array(16));
      const encodedSalt = bytesToBase64(newSalt);
      const key = await deriveEncryptionKey(password, newSalt);

      if (attempt !== authAttempt.current || hasStoredCredentials()) {
        throw new Error("Wallet setup changed. Please refresh and try again.");
      }

      // Publish the setup flag last. Never replace saved credentials.
      const updates = [
        [STORAGE_KEYS.passwordSalt, bytesToBase64(salt)],
        [STORAGE_KEYS.passwordHash, passwordHash],
        [STORAGE_KEYS.encryptionSalt, encodedSalt],
        [STORAGE_KEYS.hasPassword, "true"]
      ];
      const written = [];
      try {
        for (const [name, value] of updates) {
          const previous = localStorage.getItem(name);
          localStorage.setItem(name, value);
          written.push([name, value, previous]);
        }
      } catch {
        // Roll back only values written by this failed setup attempt.
        for (const [name, value, previous] of written.reverse()) {
          try {
            if (localStorage.getItem(name) !== value) continue;
            if (previous === null) localStorage.removeItem(name);
            else localStorage.setItem(name, previous);
          } catch { /* preserve the original setup error */ }
        }
        throw new Error("Could not save password setup. Check browser storage.");
      }

      liveKey.current = key;
      setEncryptionSalt(encodedSalt);
      setEncryptionKey(key);
      setHasPassword(true);
      setIsLocked(false);
    } finally {
      creatingPassword.current = false;
    }
  };

  const verifyPassword = async(password) => {
    const storedSalt = localStorage.getItem(STORAGE_KEYS.passwordSalt);
    const storedHash = localStorage.getItem(STORAGE_KEYS.passwordHash);

    if (!storedSalt || !storedHash) {
      return false;
    }

    const saltBytes = base64ToBytes(storedSalt);
    const passwordHash = await derivePasswordHash(password, saltBytes);

    return passwordHash === storedHash;
  };

  useEffect(() => {
    if (!hasPassword || isLocked) {
      return;
    }

    let timer;

    const resetTimer = () => {
      clearTimeout(timer);
    
      timer = setTimeout(() => {
        lockWallet();
      }, AUTO_LOCK_MS);
    };

    resetTimer() ;

    window.addEventListener("mousemove", resetTimer);
    window.addEventListener("keydown", resetTimer);
    window.addEventListener("click", resetTimer);
    window.addEventListener("touchstart", resetTimer);

    return() => {
      clearTimeout(timer);

      window.removeEventListener("mousemove", resetTimer);
      window.removeEventListener("keydown", resetTimer);
      window.removeEventListener("click", resetTimer);
      window.removeEventListener("touchstart", resetTimer);
    };
  }, [hasPassword, isLocked, lockWallet]);

  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key === null || Object.values(STORAGE_KEYS).includes(event.key)) {
        lockWallet();
        setHasPassword(hasStoredCredentials());
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [lockWallet]);

  return (
    <LockContext.Provider
      value = {{
        isLocked,
        hasPassword,
        createPassword,
        verifyPassword,
        lockWallet,
        unlockWallet,
        encryptionKey,
        encryptionSalt,
        isKeyCurrent
      }}
    >
      {children}
    </LockContext.Provider>
  );
};

const useLock = () => {
  const context = useContext(LockContext);

  if (!context) {
    throw new Error("useLock must be used inside LockProvider");
  }

  return context;
};

export { LockProvider, useLock };
