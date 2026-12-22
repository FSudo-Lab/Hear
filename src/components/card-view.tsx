import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const keyFor = (userId: string) => `hear:card-view:${userId}`;

function readCardView(userId: string): boolean {
  try {
    return localStorage.getItem(keyFor(userId)) === "1";
  } catch {
    return false;
  }
}

type CardViewValue = { cardView: boolean; setCardView: (on: boolean) => void };

const CardViewContext = createContext<CardViewValue | null>(null);

/** Remembers the signed-in person's card-view choice on this browser. */
export function CardViewProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [cardView, setOn] = useState(() => readCardView(userId));
  useEffect(() => {
    setOn(readCardView(userId));
  }, [userId]);
  const setCardView = (on: boolean) => {
    setOn(on);
    try {
      localStorage.setItem(keyFor(userId), on ? "1" : "0");
    } catch {
      /* ignore */
    }
  };
  return (
    <CardViewContext.Provider value={{ cardView, setCardView }}>
      {children}
    </CardViewContext.Provider>
  );
}

export function useCardView() {
  const value = useContext(CardViewContext);
  if (!value) throw new Error("useCardView must be used inside CardViewProvider");
  return value;
}
