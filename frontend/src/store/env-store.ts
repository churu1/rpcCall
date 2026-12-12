import { resolveText } from "@/lib/request-data";
import { create } from "zustand";

interface EnvState {
  environments: Environment[];
  activeEnv: Environment | null;
  loadEnvironments: () => Promise<void>;
  saveEnvironment: (name: string, variables: Record<string, string>) => Promise<Environment>;
  updateEnvironment: (id: number, name: string, variables: Record<string, string>, color?: string, isProduction?: boolean) => Promise<void>;
  deleteEnvironment: (id: number) => Promise<void>;
  setActive: (id: number) => Promise<void>;
  resolveVariables: (text: string) => string;
}

export const useEnvStore = create<EnvState>((set, get) => ({
  environments: [],
  activeEnv: null,

  loadEnvironments: async () => {
    const envs = (await window.go.main.App.ListEnvironments()) ?? [];
    const active = await window.go.main.App.GetActiveEnvironment();
    set({ environments: envs, activeEnv: active ?? null });
  },

  saveEnvironment: async (name, variables) => {
    const created = await window.go.main.App.SaveEnvironmentSettings(0, name, variables, "", false);
    await get().loadEnvironments();
    return created;
  },

  updateEnvironment: async (id, name, variables, color, isProduction) => {
    if (color === undefined && isProduction === undefined) {
      await window.go.main.App.UpdateEnvironment(id, name, variables);
    } else {
      const env = get().environments.find(e => e.id === id);
      await window.go.main.App.SaveEnvironmentSettings(id, name, variables, color ?? env?.color ?? "", isProduction ?? env?.isProduction ?? false);
    }
    await get().loadEnvironments();
  },

  deleteEnvironment: async (id) => {
    await window.go.main.App.DeleteEnvironment(id);
    await get().loadEnvironments();
  },

  setActive: async (id) => {
    await window.go.main.App.SetActiveEnvironment(id);
    await get().loadEnvironments();
  },

  resolveVariables: (text) => resolveText(text, get().activeEnv?.variables),
}));
