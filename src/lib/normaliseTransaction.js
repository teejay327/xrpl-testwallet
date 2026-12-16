const normaliseTransaction = (rawTx, activeAddress) => {
  const tx = rawTx?.tx_json || rawTx?.tx || rawTx;
  const meta = rawTx?.meta || tx?.meta;
  const validated = rawTx?.validated === true || tx?.validated === true;

  // A validated transaction may still have failed. Only count completed
  // payments with an actual XRP delivery, not the requested maximum.
  if (!tx || tx.TransactionType !== "Payment" ||
      !validated || meta?.TransactionResult !== "tesSUCCESS") return null;

  if (tx.Account !== activeAddress && tx.Destination !== activeAddress) return null;

  if (tx.Account === tx.Destination) return null;

  const delivered = meta.delivered_amount;

  if (typeof delivered !== "string" || !/^[0-9]+$/.test(delivered)) return null;

  const incoming = tx.Destination === activeAddress;

  // A sender paying in an issued currency is not sending XRP.
  if (!incoming && tx.SendMax && typeof tx.SendMax !== "string") return null;

  const amount = Number(delivered) / 1_000_000;

  if (!Number.isFinite(amount) || amount <= 0) return null;

  const timestamp = rawTx?.close_time_iso || tx?.close_time_iso ||
    (Number.isFinite(tx.date)
      ? new Date((946684800 + tx.date) * 1000).toISOString()
      : null);

  return {
    hash: rawTx?.hash || tx.hash,
    incoming,
    direction: incoming ? "Received" : "Sent",
    amount,
    counterparty: incoming ? tx.Account : tx.Destination,
    timestamp,
    validated
  };
};

export default normaliseTransaction;