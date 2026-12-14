import { useMemo, useState, useEffect, useRef } from "react";
import { useWallet } from "../context/WalletContext.jsx";
import Card, { CardHeader, CardTitle, CardContent, CardFooter, CardDescription } from "../components/ui/Card.jsx";
import Button from "../components/ui/Button.jsx";
import Input from "../components/ui/Input.jsx";
import Label from "../components/ui/Label.jsx";
import { getBalance } from "../xrpl/client.js";
import { isValidClassicAddress, Wallet  } from "xrpl";
import { useLock } from "../context/LockContext.jsx";
import PasswordSetup from "../components/PasswordSetup.jsx";
import { decryptSeed } from "../utils/crypto.js";

const short = (s) => (s ? `${s.slice(0,6)}...${s.slice(-6)}` : "");

const Accounts = () => {
const {accounts, activeId, selectAccount, addAccount, removeAccount, renameAccount, exportAccounts, importAccounts } = useWallet();
const [label, setLabel] = useState("");
const [address, setAddress] = useState("");
const [seed,setSeed] = useState("");
const [error, setError] = useState("");
const [revealedId, setRevealedId] = useState(null);
const [copiedId, setCopiedId] = useState(null);
const [copiedAddressId, setCopiedAddressId] = useState(null);
const [balances,setBalances] = useState({});
const [loadingBalances,setLoadingBalances] = useState(false);
const [pendingAccount, setPendingAccount] = useState(null);
const [showPasswordSetup, setShowPasswordSetup] = useState(false);
const [revealedSeed, setRevealedSeed] = useState("");
const [pendingBackup, setPendingBackup] = useState(null);
const [backupPassword, setBackupPassword] = useState("");
const [importBusy, setImportBusy] = useState(false);
const [backupNotice, setBackupNotice] = useState("");
const [backupError, setBackupError] = useState("");

const canSign = (account) => Boolean(account.seed || account.encryptedSeed);

const fileInputRef = useRef(null);
const { hasPassword, encryptionKey } = useLock();

const trimmedAddress = address.trim();
const trimmedSeed = seed.trim();
const trimmedLabel = label.trim();

const canAdd = trimmedAddress.length > 0;
const canImport = trimmedSeed.length > 0;

const onClear = () => {
  setLabel("");
  setAddress("");
  setSeed("");
  setError("");
}

const addAccountWithLockCheck = async (account) => {
  const isFirstAccount = accounts.length === 0 && !hasPassword;

  if (isFirstAccount) {
    console.log("First account detected - password setup required");
    setPendingAccount(account);
    setShowPasswordSetup(true);
    return;
  }

  await addAccount(account);
}

const onAdd = () => {
  const accountToAdd = {
    id: crypto.randomUUID(),
    label: trimmedLabel || "Watch Account",
    address: trimmedAddress
  };

  if (!isValidClassicAddress(trimmedAddress)) {
    setError("Invalid XRPL address - it must be at least 25 characters starting with r");
    return;
  }

  setError("");

  addAccountWithLockCheck(accountToAdd);
  onClear();
};

const onGenerate = () => {  
  const wallet = Wallet.generate();
  
  const accountToAdd = {
    id: crypto.randomUUID(),
    label: trimmedLabel || `Testnet Wallet ${accounts.length + 1}`,
    address: wallet.address,
    seed: wallet.seed
  }

  addAccountWithLockCheck(accountToAdd);

  onClear();
}

const onImport = () => {
  try {
    const wallet = Wallet.fromSeed(trimmedSeed);

    const accountToAdd = {
      id: crypto.randomUUID(),
      label: trimmedLabel || `Imported Wallet ${accounts.length + 1}`,
      address: wallet.address,
      seed: trimmedSeed
    }

    setError("");
    addAccountWithLockCheck(accountToAdd);
    onClear();
  } catch(err) {
    console.error("IMPORT ERROR", err);
    setError("Invalid seed - unable to import wallet.");
  }
}

  const onKeyDown = (e) => {
    if (e.key === "Enter") {
      if (trimmedSeed) {
        onImport();
      } else if (trimmedAddress) {
        onAdd();
      }
    };
  };

  const toggleReveal = async(account) => {
    if (revealedId === account.id) {
      setRevealedId(null);
      setRevealedSeed("");
      return;
    }

    let seedToReveal = "";

    if (account.encryptedSeed) {
      if (!encryptionKey) {
        console.error("Encryption key is not available");
        return;
      }

      seedToReveal = await decryptSeed(
        account.encryptedSeed,
        encryptionKey
      );
    } else if (account.seed) {
      seedToReveal = account.seed;
    } else {
      return;
    }

    setRevealedSeed(seedToReveal);
    setRevealedId(account.id);

    setTimeout(() => {
      setRevealedId(null);
      setRevealedSeed("");
    }, 10000);
  };

  const copySeed = async(account) => {
    try {
      let seedToCopy = "";

      if (account.encryptedSeed) {
        if (!encryptionKey) {
          console.error("Encryption key is not avaialble");
          return;
        }

        seedToCopy = await decryptSeed(
          account.encryptedSeed,
          encryptionKey
        );
      } else if (account.seed) {
        seedToCopy = account.seed;
      } else {
        return;
      }
      
      await navigator.clipboard.writeText(seedToCopy);
      setCopiedId(account.id);

      setTimeout(() => {
        setCopiedId(null);
      }, 2000);
    } catch(err) {
      console.error("Copy failed:", err);
    }
  }

  const copyAddress = async(address,id) => {
    try {
      await navigator.clipboard.writeText(address);
      setCopiedAddressId(id);

      setTimeout(() => {
        setCopiedAddressId(null);
      }, 2000);
    } catch(err) {
      console.error("Copy address failed:", err);
    }
  }

  const handleRename = (account) => {
    const newLabel = window.prompt("Enter new account label:", account.label);

    if (!newLabel) return;
    const trimmedLabel = newLabel.trim();
    if (!trimmedLabel) return;
    renameAccount(account.id, trimmedLabel);
  };

  const handleExport = () => {
    setBackupError("");
    setBackupNotice("");
    try {
      exportAccounts();
      setBackupNotice("Backup prepared for download. Keep the original wallet password.");
    } catch (error) {
      setBackupError(error.message || "Wallet export failed");
    }
  };

  const finishImport = async (backup, password = "") => {
    setImportBusy(true);
    setBackupError("");
    setBackupNotice("");

    try {
      await importAccounts(backup, password);
      setPendingBackup(null);
      setBackupNotice("Import complete. Existing wallet addresses were kept.");
    } catch (error) {
      setBackupError(error.message || "Import failed - no new accounts were added.");
    } finally {
      setBackupPassword("");
      setImportBusy(false);
    }
  };

  const handleImport = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setPendingBackup(null);
    setBackupPassword("");
    setBackupError("");
    setBackupNotice("");

    if (!encryptionKey) {
      setBackupError("Create or unlock your wallet before importing a backup.");
      return;
    }

    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch {
      setBackupError("Import failed - selected file is not valid JSON.");
      return;
    }

    if (!Array.isArray(backup)) {
      if (
        backup?.format !== "xrpl-wallet-backup" ||
        backup.version !== 1 ||
        !Array.isArray(backup.accounts)
      ) {
        setBackupError("Unsupported wallet backup format.");
        return;
      }

      if (backup.accounts.some((account) => account?.encryptedSeed)) {
        setPendingBackup(backup);
        return;
      }
    }

    await finishImport(backup);
  };

  // Clear the password prompt if the wallet locks.
  useEffect(() => {
    if (!encryptionKey) {
      setPendingBackup(null);
      setBackupPassword("");
      setRevealedId(null);
      setRevealedSeed("");
    }
  }, [encryptionKey]);

  useEffect(() => {
    const loadBalances = async() => {
      console.log("Loading balances for these accounts", accounts.length, "accounts");
      if (accounts.length === 0) {
        setBalances({});
        return;
      }

      setLoadingBalances(true);

      try {
        const results = await Promise.all(
          accounts.map(async (account) => {
            try {
              const balance = await getBalance(account.address);
              console.log("Balance for", account.label, "=", balance);
              return {
                address: account.address,
                balance
              };
            } catch {
              return {
                address: account.address,
                balance: null
              };
            }
          })
        );

        const nextBalances = {};

        results.forEach((item) => {
          nextBalances[item.address] = item.balance;
        });

        setBalances(nextBalances);
        console.log("Balances loaded", nextBalances);
      } finally {
        setLoadingBalances(false);
      }
    };

    loadBalances();
  }, [accounts]);

  useEffect(() => {
    if (!pendingAccount || !encryptionKey) {
      return;
    }

    const storePendingAccount = async() => {
      try {
        await addAccount(pendingAccount);
        setPendingAccount(null);
      } catch(err) {
        console.error("Failed to store pending account:", err);
      }
    };
    storePendingAccount();
  }, [pendingAccount, encryptionKey]);

  const sortedAccounts = [...accounts].sort((a,b) => {
    if (a.id === activeId) return -1;
    if (b.id === activeId) return 1;
    return 0;
  });

  const totalAccounts = accounts.length;
  const signingAccounts = accounts.filter((a) => canSign(a)).length;
  const watchOnlyAccounts = accounts.filter((a) => !canSign(a)).length;

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Accounts</CardTitle>
          <CardDescription>Add a Testnet address and select it as active</CardDescription>
        </CardHeader>

        <CardContent className="grid gap-4">
          <div className="grid gap-1">
            <Label>Label</Label>
            <Input 
              value={label} 
              onChange={(e) => setLabel(e.target.value)} 
              placeholder="Firstname Familyname"
              onKeyDown={onKeyDown}
            />
          </div>

          <div className="grid gap-1">
            <Label>XRPL Address (watch-only)</Label>
            <Input 
              value={address} 
              onChange={(e) => setAddress(e.target.value)} 
              placeholder="r12345678..."
              onKeyDown={onKeyDown}
            />
          </div>

          <div className="grid gap-1">
            <Label>Seed (signing wallet import)</Label>
            <Input
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              placeholder="sEd..."
              onKeyDown={onKeyDown}
            />
          </div>


          {error && (
            <div className="text-sm text-rose-400">
              {error}
            </div>
          )}

          {!hasPassword && !showPasswordSetup && (
            <Button onClick={() => setShowPasswordSetup(true)}>
              Create a temporary wallet password
            </Button>
          )}

          {showPasswordSetup && (
            <PasswordSetup 
              message="Create a password before adding your first wallet"
              onSuccess={() => {
                // The existing pending-account effect stores an account, if any.
                setShowPasswordSetup(false);
              }}
            />
          )}
        </CardContent>



        <CardFooter className="flex flex-wrap gap-3">
          <Button onClick={onAdd} disabled={!canAdd}>
            Add watch-only account - can receive but not send XRP
          </Button>

          <Button variant="secondary" onClick={onGenerate}>
            Generate Testnet Wallet
          </Button>

          <Button variant="secondary" onClick={onImport}>
            Import by Seed
          </Button>

          <Button variant="ghost" onClick={onClear}>
            Clear
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Wallet statistics</CardTitle>
        </CardHeader>

        <CardContent>
          <div className="grid max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
              <span className="text-slate-400">Total accounts</span>
              <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs text-slate-100">
                {totalAccounts}
              </span>
  
              <span className="text-slate-400">Can send</span>
              <span className="rounded-full bg-emerald-500/10 px-2 py--0.5 text-xs text-emerald-300">
                {signingAccounts}
              </span>

              <span className="text-slate-400">Watch only</span>
              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-300">
                {watchOnlyAccounts}
              </span>
          </div>
        </CardContent>
      </Card>

      <div className="mt-4 flex justify-center gap-3">
        <Button
          variant="secondary"
          size="sm"
          onClick={handleExport}
          disabled={!encryptionKey || accounts.length === 0 || importBusy}
        >
          Export Wallets
        </Button>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            if (!encryptionKey) {
              setBackupNotice("");
              setBackupError("Create or unlock your wallet before importing a backup.");
              return;
            }
            fileInputRef.current?.click();
          }}
          disabled={importBusy}
        >
          Import Wallets
        </Button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json"
          className="hidden"
          onChange={handleImport}
        />
      </div>

      {pendingBackup && (
        <div className="mx-auto grid w-full max-w-sm gap-2 rounded-lg border border-slate-800 bg-slate-900/40 p-3">
          <Label>Original backup password</Label>
          <div className="text-xs text-slate-400">
            Enter the password used when this backup was exported.
          </div>
          <input
            type="password"
            className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            autoComplete="off"
            value={backupPassword}
            onChange={(event) => setBackupPassword(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && backupPassword && !importBusy) {
                event.preventDefault();
                finishImport(pendingBackup, backupPassword);
              }
            }}
            disabled={importBusy}
          />
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={importBusy || !backupPassword}
              onClick={() => finishImport(pendingBackup, backupPassword)}
            >
              {importBusy ? "Importing..." : "Restore wallets"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={importBusy}
              onClick={() => {
                setPendingBackup(null);
                setBackupPassword("");
                setBackupError("");
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {backupError && (
        <div role="alert" className="text-center text-xs text-rose-400">
          {backupError}
        </div>
      )}

      {backupNotice && (
        <div role="status" className="text-center text-xs text-emerald-300">
          {backupNotice}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Saved accounts</CardTitle>
        </CardHeader>

        <CardContent className="grid gap-2">
          { accounts.length === 0 && (
            <div className="text-sm text-slate-300">
              No accounts yet - please add, generate, or import one by seed.
            </div>
          )}

          {sortedAccounts.map((a) => {
            const active = a.id === activeId;

            if (active) {
              console.log("UI active account:", a.label, a.id);
            }

            return(
              <div
                key={a.id}
                className={
                  "flex items-center justify-between rounded-lg border p-3 " +
                  (active ? "border-emerald-500/60 bg-emerald-500/10" : "border-slate-800 bg-slate-900/30")
                }
              >
                <button
                  type="button"
                  className="text-left"

                  onClick={() => {
                    console.log("Account clicked:", a.label, a.id);
                    selectAccount(a.id);
                  }}
                  title="Select this account"
                >
                  <div className="flex items-center gap-2 font-semibold text-slate-100">
                    <span>{a.label} </span>
                    
                    {active && (
                      <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 
                        text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
                        Active
                      </span>
                    )}

                    {canSign(a) ? (
                      <span className="text-emerald-400 text-[10px] border border-emerald-500/40 px-1 rounded">
                        Can send
                      </span>
                    ): (
                      <span className="text-amber-400 text-[10px] border border-amber-500/40 px-1 rounded">
                        Watch only
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-slate-300">{short(a.address)}</div>


                  <div className="mt-1 text-xs text-slate-400">
                    Balance:{" "}
                    {loadingBalances
                      ? "Loading..."
                      : balances[a.address] !== null && balances[a.address] !== undefined
                      ? `${Number(balances[a.address]).toFixed(2)} XRP`
                      : "Unavailable"
                    }
                  </div>

                  {canSign(a) && revealedId === a.id && (
                    <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 
                      p-2 text-xs break-all text-amber-200">
                        {revealedSeed}
                    </div>
                  )}

                  {canSign(a) && (
                    <div className="mt-1 text-[11px] text-amber-400">
                      Generated in app
                    </div>
                  )}
                </button>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    className="text-emerald-400 hover:text-emerald-200 text-xs transition"
                    onClick={() => copyAddress(a.address, a.id)}
                  >
                    {copiedAddressId === a.id ? "Copied!" : "Copy address"}
                  </button>

                  {canSign(a) && (
                    <>
                      <button
                        type="button"
                        className="text-xs text-amber-400 hover:text-amber-200"
                        onClick={() => toggleReveal(a)}
                      >
                        {revealedId === a.id ? "Hide seed" : "Reveal seed"}
                      </button>

                      <button
                        type="button"
                        className="text-xs text-amber-400 hover:text-amber-200"
                        onClick={() => copySeed(a)}
                      >
                        {copiedId === a.id ? "Copied!" : "Copy seed"}
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    className="text-xs text-slate-300 hover:text-slate-200"
                    onClick={() => handleRename(a)}
                  >
                    Rename
                  </button>

                  <button 
                    type="button" 
                    className="text-xs text-slate-500 hover:text-rose-300 transition"
                    onClick={() => {
                      if (window.confirm(`Remove ${a.label}?`)) {
                        removeAccount(a.id);
                      }
                    }} 
                  >
                    Remove
                  </button>
                </div>
              </div>
            );
          })}
        </CardContent>  
      </Card>
    </div>
  )
}

export default Accounts;