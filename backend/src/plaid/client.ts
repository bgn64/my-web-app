import { PlaidClient, PlaidEnvironment, PlaidError } from "plaid";
import type { PlaidConfig } from "../config.js";

export interface PlaidAccountData {
  readonly accountId: string;
  readonly name: string;
  readonly currency: string | null;
}

export interface PlaidTransactionData {
  readonly transactionId: string;
  readonly accountId: string;
  readonly date: string;
  readonly name: string;
  readonly merchantName: string | null;
  readonly amount: number;
  readonly pending: boolean;
}

export interface PlaidSyncPage {
  readonly added: readonly PlaidTransactionData[];
  readonly modified: readonly PlaidTransactionData[];
  readonly removed: readonly { readonly transactionId: string; readonly accountId: string }[];
  readonly accounts: readonly PlaidAccountData[];
  readonly nextCursor: string;
  readonly hasMore: boolean;
}

export interface PlaidGateway {
  createLinkToken(userId: string): Promise<{ linkToken: string; expiration: string }>;
  exchangePublicToken(publicToken: string): Promise<{
    accessToken: string;
    itemId: string;
    institutionId: string | null;
    institutionName: string | null;
    accounts: readonly PlaidAccountData[];
  }>;
  syncTransactions(accessToken: string, cursor: string | null): Promise<PlaidSyncPage>;
  removeItem(accessToken: string): Promise<void>;
}

const environments: Record<PlaidConfig["environment"], string> = {
  sandbox: PlaidEnvironment.Sandbox,
  development: "https://development.plaid.com",
  production: PlaidEnvironment.Production,
};

export class PlaidGatewayError extends Error {
  constructor(
    message: string,
    readonly statusCode: number | null,
    readonly errorCode: string | null,
  ) {
    super(message);
    this.name = "PlaidGatewayError";
  }
}

function toGatewayError(error: unknown) {
  if (error instanceof PlaidGatewayError) return error;
  if (error instanceof PlaidError) {
    const body = typeof error.body === "object" && error.body !== null ? error.body as Record<string, unknown> : {};
    const code = typeof body.error_code === "string" ? body.error_code : null;
    const type = typeof body.error_type === "string" ? body.error_type : null;
    const message = code === "ITEM_LOGIN_REQUIRED"
      ? "This bank connection needs to be reconnected."
      : type === "ITEM_ERROR"
        ? "Plaid reported an issue with this bank connection."
        : "Plaid could not complete the request.";
    return new PlaidGatewayError(message, typeof error.statusCode === "number" ? error.statusCode : null, code);
  }
  return new PlaidGatewayError("Could not reach Plaid.", null, null);
}

export function createPlaidGateway(config: PlaidConfig): PlaidGateway {
  const client = new PlaidClient({
    clientId: config.clientId,
    secret: config.secret,
    environment: environments[config.environment],
    timeoutInSeconds: 20,
  });

  return {
    async createLinkToken(userId) {
      try {
        const response = await client.link.createToken({
          client_name: config.clientName.slice(0, 30),
          language: "en",
          country_codes: config.countryCodes as never,
          user: { client_user_id: userId },
          products: ["transactions"],
        });
        return { linkToken: response.link_token, expiration: response.expiration };
      } catch (error) {
        throw toGatewayError(error);
      }
    },
    async exchangePublicToken(publicToken) {
      try {
        const exchanged = await client.item.exchangePublicToken({ public_token: publicToken });
        const accessToken = exchanged.access_token;
        const itemId = exchanged.item_id;
        let institutionId: string | null = null;
        let institutionName: string | null = null;
        try {
          const item = await client.item.get({ access_token: accessToken });
          institutionId = item.item.institution_id ?? null;
          institutionName = item.item.institution_name ?? null;
        } catch {
          // Institution metadata is optional; the connection still works without it.
        }
        if (institutionId && !institutionName) {
          try {
            const institution = await client.institutions.getById({
              institution_id: institutionId,
              country_codes: config.countryCodes as never,
            });
            institutionName = institution.institution.name;
          } catch {
            // Leave the institution name unset.
          }
        }
        const accounts = await client.accounts.get({ access_token: accessToken });
        return {
          accessToken,
          itemId,
          institutionId,
          institutionName,
          accounts: accounts.accounts.map((account) => ({
            accountId: account.account_id,
            name: account.name || account.official_name || "Account",
            currency: account.balances.iso_currency_code ?? null,
          })),
        };
      } catch (error) {
        throw toGatewayError(error);
      }
    },
    async syncTransactions(accessToken, cursor) {
      try {
        const response = await client.transactions.sync({
          access_token: accessToken,
          ...(cursor ? { cursor } : {}),
        });
        return {
          added: response.added.map(normalizeTransaction),
          modified: response.modified.map(normalizeTransaction),
          removed: response.removed.map((transaction) => ({
            transactionId: transaction.transaction_id,
            accountId: transaction.account_id,
          })),
          accounts: response.accounts.map((account) => ({
            accountId: account.account_id,
            name: account.name || account.official_name || "Account",
            currency: account.balances.iso_currency_code ?? null,
          })),
          nextCursor: response.next_cursor,
          hasMore: response.has_more,
        };
      } catch (error) {
        throw toGatewayError(error);
      }
    },
    async removeItem(accessToken) {
      try {
        await client.item.remove({ access_token: accessToken });
      } catch (error) {
        throw toGatewayError(error);
      }
    },
  };
}

function normalizeTransaction(transaction: {
  transaction_id: string;
  account_id: string;
  date: string;
  name: string;
  merchant_name?: string | null;
  amount: number;
  pending: boolean;
}): PlaidTransactionData {
  return {
    transactionId: transaction.transaction_id,
    accountId: transaction.account_id,
    date: transaction.date,
    name: transaction.name,
    merchantName: transaction.merchant_name ?? null,
    amount: transaction.amount,
    pending: transaction.pending,
  };
}
