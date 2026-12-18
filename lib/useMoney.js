"use client";

import { createContext, useCallback, useContext } from "react";
import { money } from "./format";

// The currency of the trip being shown. TripView provides it; components inside a trip format
// amounts with useMoney() so they don't need the currency passed down.
const CurrencyContext = createContext("INR");
export const CurrencyProvider = CurrencyContext.Provider;
export const useCurrency = () => useContext(CurrencyContext);
export function useMoney() {
  const currency = useCurrency();
  return useCallback((n) => money(n, currency), [currency]);
}
