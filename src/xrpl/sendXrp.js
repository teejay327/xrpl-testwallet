import { Wallet, xrpToDrops, isValidClassicAddress } from "xrpl";
import { getClient } from "./client";

const sendXrp = async ({ seed, destination, amount, expectedAccount, canSign }) => {
  const requireSigningSession = () => {
    if (typeof canSign !== "function" || !canSign()) {
      throw new Error("Wallet locked or changed before signing");
    }
  };

  requireSigningSession();

  if (!isValidClassicAddress(destination) || !isValidClassicAddress(expectedAccount) ||
      destination === expectedAccount) {
    throw new Error("Invalid payment address");
  }

  if (typeof amount !== "string" || !/^[0-9]+(?:\.[0-9]{1,6})?$/.test(amount) ||
      !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
    throw new Error("Invalid XRP amount");
  }

  let wallet;

  try {
    wallet = Wallet.fromSeed(seed);
  } catch {
    throw new Error("Invalid signing seed");
  }

  if (wallet.classicAddress !== expectedAccount) {
    throw new Error("Signing seed does not match the selected wallet");
  }

  let client, prepared;

  try {
    client = await getClient();

    prepared = await client.autofill({
      TransactionType: "Payment",
      Account: wallet.classicAddress,
      Destination: destination,
      Amount: xrpToDrops(amount)
    });
  } catch {
    throw new Error("Unable to prepare payment. No payment was submitted.");
  }

  // The wallet could have locked while waiting for the network.
  requireSigningSession();

  let signed;

  try {
    signed = wallet.sign(prepared);
  } catch {
    throw new Error("Unable to sign payment. No payment was submitted.");
  }

  requireSigningSession();

  let response;

  try {
    response = await client.submitAndWait(signed.tx_blob);
  } catch {
    throw new Error(
      "Payment outcome could not be confirmed. Check this transaction on the Testnet Explorer before retrying: " + signed.hash
    );
  }

  const result = response?.result;
  const code = result?.meta?.TransactionResult;

  if (result?.validated !== true || !code) {
    throw new Error(
      "Payment outcome could not be confirmed. Check this transaction on the Testnet Explorer before retrying: " + signed.hash
    );
  }

  if (code !== "tesSUCCESS") {
    throw new Error(
      "Payment did not succeed: " + code + ". Transaction: " + signed.hash
    );
  }

  if (result.hash && result.hash.toUpperCase() !== signed.hash.toUpperCase()) {
    throw new Error(
      "Unexpected transaction hash. Check the submitted transaction before retrying: " + signed.hash
    );
  }

  return signed.hash;
};

export default sendXrp;