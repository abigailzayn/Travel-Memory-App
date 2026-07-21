"use client";

import { useEffect, useRef } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

type PostcardStatusUpdate = {
  id?: string;
  status?: "locked" | "unlocked";
};

type UsePostcardSubscriptionOptions = {
  supabase: SupabaseClient;
  recipientId?: string;
  enabled: boolean;
  onPostcardUnlocked: (postcardId: string) => void;
};

/**
 * Listens only for the signed-in recipient's postcard status changes. RLS on
 * `postcards` remains the security boundary; the recipient_id filter keeps the
 * Realtime stream small and avoids handling unrelated rows in the browser.
 */
export function usePostcardSubscription({
  supabase,
  recipientId,
  enabled,
  onPostcardUnlocked,
}: UsePostcardSubscriptionOptions) {
  const onPostcardUnlockedRef = useRef(onPostcardUnlocked);

  useEffect(() => {
    onPostcardUnlockedRef.current = onPostcardUnlocked;
  }, [onPostcardUnlocked]);

  useEffect(() => {
    if (!enabled || !recipientId) return;

    const channel = supabase
      .channel(`postcard-unlocks:${recipientId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "postcards",
          filter: `recipient_id=eq.${recipientId}`,
        },
        (payload) => {
          const current = payload.new as PostcardStatusUpdate;
          const previous = payload.old as PostcardStatusUpdate;

          if (
            current.id
            && current.status === "unlocked"
            && previous.status !== "unlocked"
          ) {
            onPostcardUnlockedRef.current(current.id);
          }
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [enabled, recipientId, supabase]);
}
