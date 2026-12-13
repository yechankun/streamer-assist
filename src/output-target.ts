import { createContext, useContext, useLayoutEffect, type Dispatch, type SetStateAction } from "react";
import { PageActivityContext } from "./activity";

export const OutputTarget = createContext<{
  bind?: Dispatch<SetStateAction<string | null>>;
  published?: string;
}>({});

// Only an actual stage on the active tab can offer one-click presentation.
// Opening a draft, settings or a second window never changes the public source.
export function useOutputRound(id?: string) {
  const { bind, published } = useContext(OutputTarget);
  const visible = useContext(PageActivityContext);
  useLayoutEffect(() => {
    if (!visible || !id || !bind) return;
    bind(id);
    return () => bind(previous => previous === id ? null : previous);
  }, [bind, visible, id]);
  return visible && !!id && id === published;
}
