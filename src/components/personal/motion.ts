// One set of springs for the whole app. Presses and menus are CSS (see --ease-out-ui in personal.css).
export const MOVE = {
  pill: { type: "spring", visualDuration: 0.29, bounce: 0.15 },
  sheetOpen: { type: "spring", visualDuration: 0.33, bounce: 0 },
  sheetLoose: { type: "spring", visualDuration: 0.25, bounce: 0.2 },
  avatar: { type: "spring", visualDuration: 0.375, bounce: 0.3 },
  list: { type: "spring", visualDuration: 0.29, bounce: 0 },
} as const;
