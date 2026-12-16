import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLock } from "./LockContext.jsx";
import { encryptSeed, decryptSeed, deriveEncryptionKey, base64ToBytes } from "../utils/crypto.js";
import * as xrpl from "xrpl";

const isLegacySigningAccount = account => Boolean(account?.seed);
const encryptLegacyAccount = async(account, encryptionKey) => {
  if (!account?.seed) return account;

  if (!encryptionKey) {
    throw new Error("Cannot migrate a signing account while the wallet is locked");
  }

  if (account.encryptedSeed) {
    throw new Error("Account contains both seed formats - manual verification required");
  }

  let wallet;
  try {
    wallet = xrpl.Wallet.fromSeed(account.seed);
  } catch {
    throw new Error("Invalid legacy signing seed");
  }
  if (wallet.classicAddress !== account.address) {
    throw new Error("Legacy seed does not match its wallet address");
  }

  const encryptedSeed = await encryptSeed(account.seed, encryptionKey);
  return { id: account.id, label: account.label, address: account.address, encryptedSeed };
}

const accountsUnchanged = (originalAccounts, currentAccounts) => {
  if (originalAccounts.length !== currentAccounts.length) {
    return false;
  }

  return originalAccounts.every(
    (account, index) => account === currentAccounts[index]
  );
};

// Version 1 matches the existing parameters in utils/crypto.js.
const BACKUP_FORMAT = "xrpl-wallet-backup";
const BACKUP_VERSION = 1;
const BACKUP_ENCRYPTION = {
  algorithm: "AES-GCM",
  keyLength: 256,
  kdf: "PBKDF2",
  hash: "SHA-256",
  iterations: 250_000
};

const decodeBackupSalt = (salt) => {
  try {
    if (typeof salt !== "string") throw new Error();
    const bytes = base64ToBytes(salt);
    if (bytes.length !== 16) throw new Error();
    return bytes;
  } catch {
    throw new Error("Backup has an invalid encryption salt");
  }
};

const validEncryptedSeed = (encryptedSeed) => {
  try {
    return Boolean(
      encryptedSeed &&
      typeof encryptedSeed.ciphertext === "string" &&
      typeof encryptedSeed.iv === "string" &&
      base64ToBytes(encryptedSeed.iv).length === 12 &&
      base64ToBytes(encryptedSeed.ciphertext).length > 16
    );
  } catch {
    return false;
  }
};

// Export only the supported account fields; never export a plaintext seed.
const buildBackup = (accounts, encryptionKey, encryptionSalt) => {
  if (!encryptionKey || !encryptionSalt) {
    throw new Error("Unlock the wallet before exporting");
  }

  if (accounts.some(isLegacySigningAccount)) {
    throw new Error("Cannot export wallets while legacy seed migration is pending");
  }

  decodeBackupSalt(encryptionSalt);

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    encryption: { ...BACKUP_ENCRYPTION, salt: encryptionSalt },
    accounts: accounts.map((account) => {
      const record = {
        id: account.id,
        label: account.label,
        address: account.address
      };

      if (account.encryptedSeed) {
        if (!validEncryptedSeed(account.encryptedSeed)) {
          throw new Error("Cannot export a malformed encrypted seed");
        }
        record.encryptedSeed = {
          ciphertext: account.encryptedSeed.ciphertext,
          iv: account.encryptedSeed.iv
        };
      }

      return record;
    })
  };
};

// Legacy arrays remain supported. A portable backup uses its own salt and password.
const prepareImportedAccounts = async (backup, backupPassword, encryptionKey) => {
  if (!encryptionKey) {
    throw new Error("Create or unlock your wallet before importing");
  }

  const portable = !Array.isArray(backup);
  let records = backup;
  let sourceKey = encryptionKey;

  if (portable) {
    if (
      backup?.format !== BACKUP_FORMAT ||
      backup.version !== BACKUP_VERSION ||
      !Array.isArray(backup.accounts)
    ) {
      throw new Error("Unsupported wallet backup format");
    }

    const metadata = backup.encryption;

    if (
      !metadata ||
      Object.entries(BACKUP_ENCRYPTION).some(
        ([name, value]) => metadata[name] !== value
      )
    ) {
      throw new Error("Unsupported backup encryption parameters");
    }

    const backupSalt = decodeBackupSalt(metadata.salt);
    records = backup.accounts;

    if (records.some((account) => account?.encryptedSeed)) {
      if (typeof backupPassword !== "string" || !backupPassword.length) {
        throw new Error("Enter the original backup password");
      }
      sourceKey = await deriveEncryptionKey(backupPassword, backupSalt);
    }
  }

  // Validate and encrypt every record before updating React state.
  return Promise.all(
    records.map(async (account) => {
      if (!account || typeof account !== "object" || Array.isArray(account)) {
        throw new Error("Invalid account record");
      }

      if (
        typeof account.address !== "string" ||
        !xrpl.isValidClassicAddress(account.address)
      ) {
        throw new Error("Imported account has an invalid XRPL address");
      }

      if (typeof account.label !== "string" || !account.label.trim()) {
        throw new Error("Imported account must have a valid label");
      }

      const hasSeed = Object.hasOwn(account, "seed");
      const hasEncryptedSeed = Object.hasOwn(account, "encryptedSeed");

      if (hasSeed && hasEncryptedSeed) {
        throw new Error("Account contains both seed formats - verification required");
      }

      if (portable && hasSeed) {
        throw new Error("Portable backups must not contain plaintext seeds");
      }

      // New local IDs avoid collisions with IDs already in this installation.
      const securedAccount = {
        id: crypto.randomUUID(),
        label: account.label.trim(),
        address: account.address
      };

      let seed;

      if (hasSeed) {
        if (typeof account.seed !== "string" || !account.seed) {
          throw new Error("Imported account contains an invalid seed");
        }
        seed = account.seed;
      } else if (hasEncryptedSeed) {
        if (!validEncryptedSeed(account.encryptedSeed)) {
          throw new Error("Imported account contains a malformed encrypted seed");
        }
        try {
          seed = await decryptSeed(account.encryptedSeed, sourceKey);
        } catch {
          throw new Error(
            portable
              ? "Cannot decrypt backup - check the original password and backup file"
              : "Cannot decrypt legacy backup with this wallet key"
          );
        }
      }

      if (hasSeed || hasEncryptedSeed) {
        let wallet;
        try {
          wallet = xrpl.Wallet.fromSeed(seed);
        } catch {
          throw new Error("Imported account contains an invalid seed");
        }

        if (wallet.classicAddress !== account.address) {
          throw new Error("Imported seed does not match the account address");
        }

        // Re-encrypt under the destination wallet's key, with a fresh IV.
        securedAccount.encryptedSeed = await encryptSeed(seed, encryptionKey);
      }

      return securedAccount;
    })
  );
};

const mergeImportedAccounts = (currentAccounts, securedAccounts) => {
  const existingAddresses = new Set(
    currentAccounts.map((account) => account.address)
  );

  const newAccounts = securedAccounts.filter((account) => {
    if (existingAddresses.has(account.address)) return false;
    existingAddresses.add(account.address);
    return true;
  });

  return newAccounts.length
    ? [...currentAccounts, ...newAccounts]
    : currentAccounts;
};

const WalletContext = createContext(null);

const LS_ACCOUNTS = "xrpl_accounts_v1";
const LS_ACTIVE = "xrpl_active_account_v1";

const WalletProvider = ({ children }) => {
  const { encryptionKey, encryptionSalt, isKeyCurrent } = useLock();
  const storageLoadFailed = useRef(false);
  const storageSnapshot = useRef(null);

  const [accounts, setAccounts] = useState(() => {
    try {
      const raw = localStorage.getItem(LS_ACCOUNTS);
      storageSnapshot.current = raw;
      const stored = JSON.parse(raw || "[]");

      if (!Array.isArray(stored) || stored.some((account) =>
        !account || typeof account !== "object" ||
        typeof account.id !== "string" || !account.id ||
        typeof account.label !== "string" ||
        typeof account.address !== "string" ||
        !xrpl.isValidClassicAddress(account.address)
      )) {
        throw new Error("Invalid stored account structure");
      }

      return stored;
    } catch {
      storageLoadFailed.current = true;
      return [];
    }
  });

  const [storageError, setStorageError] = useState(() =>
    storageLoadFailed.current
      ? "Saved account storage could not be loaded. No data has been overwritten. Keep your backups."
      : ""
  );
  const accountsRef = useRef(accounts);

  const [activeId, setActiveId] = useState(() => {
    try {
      const savedId = localStorage.getItem(LS_ACTIVE);
      return accounts.some((account) => account.id === savedId)
        ? savedId
        : accounts[0]?.id || null;
    } catch {
      return accounts[0]?.id || null;
    }
  });

  const requireCurrentStorage = () => {
    if (storageLoadFailed.current) {
      throw new Error("Saved account storage failed to load. No changes were made.");
    }
    if (localStorage.getItem(LS_ACCOUNTS) !== storageSnapshot.current) {
      throw new Error("Wallet storage changed in another tab. Refresh before making changes.");
    }
  };

  // Save first, then update the UI. Never overwrite malformed/stale storage
  // or persist an account list containing a legacy plaintext seed.
  const commitAccounts = (next) => {
    requireCurrentStorage();
    if (!isKeyCurrent(encryptionKey)) {
      throw new Error("Wallet locked or changed. Please unlock and try again.");
    }
    if (next.some(isLegacySigningAccount)) {
      throw new Error("Wait for legacy seed migration before changing accounts");
    }
    if (next === accountsRef.current) return;

    const serialized = JSON.stringify(next);
    try {
      localStorage.setItem(LS_ACCOUNTS, serialized);
    } catch {
      throw new Error("Could not save accounts to browser storage. No changes were applied.");
    }

    storageSnapshot.current = serialized;
    accountsRef.current = next;
    setAccounts(next);
    setStorageError("");
  };

  useEffect(() => {
    if (storageLoadFailed.current) return;

    const validId = accounts.some((account) => account.id === activeId)
      ? activeId
      : accounts[0]?.id || null;

    if (validId !== activeId) setActiveId(validId);
    try {
      requireCurrentStorage();
      if (validId) localStorage.setItem(LS_ACTIVE, validId);
      else localStorage.removeItem(LS_ACTIVE);
    } catch {
      // Account data remains untouched if the active selection cannot be saved.
      setStorageError("Wallet storage could not be updated. Refresh before making changes.");
    }
  }, [accounts, activeId]);

  useEffect(() => {
    if (storageLoadFailed.current || !isKeyCurrent(encryptionKey) ||
        !accounts.some(isLegacySigningAccount)) return;

    let cancelled = false;
    const originalAccounts = accountsRef.current;

    const migrate = async () => {
      try {
        const migrated = await Promise.all(
          originalAccounts.map((account) => encryptLegacyAccount(account, encryptionKey))
        );
        if (cancelled || !isKeyCurrent(encryptionKey)) return;
        if (!accountsUnchanged(originalAccounts, accountsRef.current)) return;
        commitAccounts(migrated);
      } catch {
        if (!cancelled) {
          setStorageError("Legacy seed migration failed. Original storage has been preserved.");
        }
      }
    };
    migrate();
    return () => { cancelled = true; };
  }, [accounts, encryptionKey]);

  const activeAccount = useMemo(() =>
    accounts.find((account) => account.id === activeId) || null,
  [accounts, activeId]);

  const addAccount = async (account) => {
    requireCurrentStorage();
    if (!isKeyCurrent(encryptionKey)) {
      throw new Error("Create or unlock your wallet before adding accounts");
    }
    if (accountsRef.current.some(isLegacySigningAccount)) {
      throw new Error("Wait for legacy seed migration before adding accounts");
    }

    const [secured] = await prepareImportedAccounts([account], "", encryptionKey);
    if (!isKeyCurrent(encryptionKey)) {
      throw new Error("Wallet locked during account creation. Please try again.");
    }
    requireCurrentStorage();

    const existing = accountsRef.current.find((item) => item.address === secured.address);
    if (existing) {
      // Importing a verified seed for a watch-only address upgrades that
      // existing record rather than creating a duplicate account.
      if (secured.encryptedSeed && !existing.encryptedSeed) {
        commitAccounts(accountsRef.current.map((item) =>
          item.id === existing.id
            ? { ...item, encryptedSeed: secured.encryptedSeed }
            : item
        ));
      }
      setActiveId(existing.id);
      return;
    }
    commitAccounts([secured, ...accountsRef.current]);
    setActiveId(secured.id);
  };

  const removeAccount = (id) => {
    commitAccounts(accountsRef.current.filter((account) => account.id !== id));
  };

  const selectAccount = (id) => {
    if (accountsRef.current.some((account) => account.id === id)) setActiveId(id);
  };

  const renameAccount = (id, newLabel) => {
    commitAccounts(accountsRef.current.map((account) =>
      account.id === id ? { ...account, label: newLabel } : account
    ));
  };

  const exportAccounts = () => {
    requireCurrentStorage();
    if (!isKeyCurrent(encryptionKey)) {
      throw new Error("Unlock the wallet before exporting");
    }
    const backup = buildBackup(accountsRef.current, encryptionKey, encryptionSalt);
    const data = JSON.stringify(backup, null, 2);
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = "xrpl-wallet-backup-v1.json";
    link.click();

    // Give the browser time to begin the download.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const importAccounts = async (backup, backupPassword) => {
    requireCurrentStorage();
    if (!isKeyCurrent(encryptionKey)) {
      throw new Error("Create or unlock your wallet before importing");
    }

    const securedAccounts = await prepareImportedAccounts(
      backup,
      backupPassword,
      encryptionKey
    );

    if (!isKeyCurrent(encryptionKey)) {
      throw new Error("Wallet locked or changed during import - try again");
    }

    commitAccounts(mergeImportedAccounts(accountsRef.current, securedAccounts));
  };

  return (
    <WalletContext.Provider
      value={{ accounts, activeAccount, activeId, storageError, addAccount, removeAccount, selectAccount, renameAccount, exportAccounts, importAccounts }}
    >
      {children}
    </WalletContext.Provider>
  );
};

const useWallet = () => {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used within <WalletProvider>");
  return ctx;
}

export { useWallet };
export default WalletProvider;
