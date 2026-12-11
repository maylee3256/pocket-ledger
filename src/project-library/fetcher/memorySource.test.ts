import { createMemorySource } from "./memorySource";
import { runLedgerSourceContract } from "./ledgerSource.contract";

runLedgerSourceContract("記憶體版", () => createMemorySource());
