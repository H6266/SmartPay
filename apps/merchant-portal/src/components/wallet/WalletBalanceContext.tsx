import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { portalApi, type WalletRecord } from "../../api";
import { usePortalSession } from "../../session-context";

const HIDE_KEY = "smartpay-hide-balances";
const SELECTED_KEY = "smartpay-selected-wallet-id";

interface WalletBalanceContextValue {
  wallets: WalletRecord[];
  merchantWallets: WalletRecord[];
  customerWallets: WalletRecord[];
  selectedWallet: WalletRecord | null;
  selectedWalletId: string | null;
  setSelectedWalletId: (id: string) => void;
  balancesHidden: boolean;
  toggleBalancesHidden: () => void;
  isLoading: boolean;
  isError: boolean;
  refetchWallets: () => Promise<void>;
}

const WalletBalanceContext = createContext<WalletBalanceContextValue | null>(null);

export function WalletBalanceProvider({ children }: { children: ReactNode }) {
  const session = usePortalSession();
  const queryClient = useQueryClient();
  const canRead = session.scopes.includes("payments:read");

  const [balancesHidden, setBalancesHidden] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(HIDE_KEY) === "true";
    } catch {
      return false;
    }
  });

  const [selectedWalletId, setSelectedWalletIdState] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(SELECTED_KEY);
    } catch {
      return null;
    }
  });

  const walletsQuery = useQuery({
    queryKey: ["wallets", session.selectedMerchantId],
    queryFn: portalApi.getWallets,
    enabled: canRead,
    staleTime: 15_000,
    retry: 1,
  });

  const wallets = walletsQuery.data ?? [];
  const merchantWallets = useMemo(
    () => wallets.filter((w) => w.ownerType === "merchant"),
    [wallets]
  );
  const customerWallets = useMemo(
    () => wallets.filter((w) => w.ownerType === "customer"),
    [wallets]
  );

  const selectedWallet = useMemo(() => {
    if (merchantWallets.length === 0) return wallets[0] ?? null;
    if (selectedWalletId) {
      const found = merchantWallets.find((w) => w.id === selectedWalletId);
      if (found) return found;
    }
    return merchantWallets.find((w) => w.isPrimary) ?? merchantWallets[0] ?? null;
  }, [merchantWallets, wallets, selectedWalletId]);

  useEffect(() => {
    if (selectedWallet && selectedWallet.id !== selectedWalletId) {
      setSelectedWalletIdState(selectedWallet.id);
    }
  }, [selectedWallet, selectedWalletId]);

  const setSelectedWalletId = useCallback((id: string) => {
    setSelectedWalletIdState(id);
    try {
      window.localStorage.setItem(SELECTED_KEY, id);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const toggleBalancesHidden = useCallback(() => {
    setBalancesHidden((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(HIDE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const refetchWallets = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["wallets"] });
  }, [queryClient]);

  const value = useMemo<WalletBalanceContextValue>(
    () => ({
      wallets,
      merchantWallets,
      customerWallets,
      selectedWallet,
      selectedWalletId: selectedWallet?.id ?? null,
      setSelectedWalletId,
      balancesHidden,
      toggleBalancesHidden,
      isLoading: walletsQuery.isPending,
      isError: walletsQuery.isError,
      refetchWallets,
    }),
    [
      wallets,
      merchantWallets,
      customerWallets,
      selectedWallet,
      setSelectedWalletId,
      balancesHidden,
      toggleBalancesHidden,
      walletsQuery.isPending,
      walletsQuery.isError,
      refetchWallets,
    ]
  );

  return (
    <WalletBalanceContext.Provider value={value}>
      {children}
    </WalletBalanceContext.Provider>
  );
}

export function useWalletBalance() {
  const ctx = useContext(WalletBalanceContext);
  if (!ctx) {
    throw new Error("useWalletBalance must be used inside WalletBalanceProvider");
  }
  return ctx;
}
