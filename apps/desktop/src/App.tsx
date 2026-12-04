import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "./services/tauriBridge";
import { PetStage } from "./stage/PetStage";
import { SettingsApp } from "./settings/SettingsApp";

type WindowMode = "stage" | "settings";

function initialMode(): WindowMode | null {
  if (typeof window === "undefined") {
    return "stage";
  }
  if (new URLSearchParams(window.location.search).get("window") === "settings") {
    return "settings";
  }
  return null;
}

export default function App() {
  const [mode, setMode] = useState<WindowMode | null>(initialMode);

  useEffect(() => {
    if (mode) {
      return;
    }
    if (!isTauri()) {
      setMode("stage");
      return;
    }
    try {
      setMode(getCurrentWindow().label === "settings" ? "settings" : "stage");
    } catch {
      setMode("stage");
    }
  }, [mode]);

  if (!mode) {
    return null;
  }
  return mode === "settings" ? <SettingsApp /> : <PetStage />;
}
