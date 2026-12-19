import { useHear } from "./hear";

export function useMaintenanceStatus() {
  return useHear(["maintenance"], (api) => api.getMaintenance(), true, 5000);
}
