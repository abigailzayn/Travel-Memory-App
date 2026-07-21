"use client";

import {
  ChangeEvent,
  Fragment,
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import dynamic from "next/dynamic";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { usePostcardSubscription } from "@/hooks/usePostcardSubscription";

type View = "create" | "adventure" | "memory" | "map" | "profile";
type UnlockRule = "date" | "location" | "both";
type MemoryTab = "received" | "sent";

const MemoryMap = dynamic(() => import("./memory-map"), {
  ssr: false,
  loading: () => <div className="map-loading">Loading your memory map…</div>,
});

type Postcard = {
  id: string;
  title: string;
  recipientName: string;
  message: string;
  location: string;
  senderName?: string;
  fontFamily: FontFamily;
  fontSize: FontSize;
  stampId: StampId;
  adventureId?: string;
  adventureTitle?: string;
  adventureDay?: number;
  targetLatitude?: number;
  targetLongitude?: number;
  unlockRule: UnlockRule;
  targetRadiusMeters: number;
  unlockAt: string | null;
  scheduledLocal: string | null;
  scheduledTimezone: string | null;
  image?: string;
  isUnlocked: boolean;
  isDateEligible: boolean;
  isRecipient: boolean;
  isPinned: boolean;
  isHidden: boolean;
};

type FontFamily = "classic" | "typewriter" | "handwritten";
type FontSize = "small" | "medium" | "large";
type StampId = "king" | "island" | "mediterranean" | "lighthouse" | "agent" | "flowers" | "queen" | "gecko";

type CitySearchResult = {
  place_id: number;
  lat: string;
  lon: string;
  display_name: string;
};

type PostcardRow = {
  id: string;
  recipient_name: string;
  sender_name?: string | null;
  title: string;
  stamp_id?: StampId | null;
  message: string;
  location: string;
  font_family?: FontFamily;
  font_size?: FontSize;
  adventure_id?: string | null;
  adventure_title?: string | null;
  adventure_day?: number | null;
  target_latitude?: number | null;
  target_longitude?: number | null;
  unlock_rule?: UnlockRule;
  target_radius_meters?: number | null;
  image_path: string | null;
  unlock_at: string | null;
  scheduled_local: string | null;
  scheduled_timezone: string | null;
  server_now?: string | null;
  is_unlocked: boolean;
  is_date_eligible: boolean;
  is_recipient: boolean;
  is_pinned: boolean;
  is_hidden: boolean;
};

const POSTCARD_PREVIEW_COPY = {
  date: {
    title: "Today's the day!",
    message: "We've finally arrived at the big day (today!). Wish I could be there to celebrate with you - until then, here's a memory from me.",
  },
  arrival: {
    title: "You've arrived!",
    message: "Oh, you're here? You took your time! This is me in this very spot, see if you can recreate this photo while you're here and send it back to me.",
  },
};
const DEFAULT_TITLE = POSTCARD_PREVIEW_COPY.date.title;
const DEFAULT_MESSAGE = POSTCARD_PREVIEW_COPY.date.message;
const DEFAULT_LOCATION = "";
const DEFAULT_FONT_FAMILY: FontFamily = "classic";
const DEFAULT_FONT_SIZE: FontSize = "medium";
const DEFAULT_STAMP_ID: StampId = "king";
const STAMP_OPTIONS: ReadonlyArray<{ id: StampId; label: string; src: string }> = [
  { id: "king", label: "King portrait", src: "/stamps/king.jpg" },
  { id: "island", label: "Treasure island", src: "/stamps/island.jpg" },
  { id: "mediterranean", label: "Mediterranean building", src: "/stamps/mediterranean.jpg" },
  { id: "lighthouse", label: "Lighthouse", src: "/stamps/lighthouse.jpg" },
  { id: "agent", label: "Secret agent", src: "/stamps/agent.jpg" },
  { id: "flowers", label: "Flowers", src: "/stamps/flowers.jpg" },
  { id: "queen", label: "Queen portrait", src: "/stamps/queen.jpg" },
  { id: "gecko", label: "Gecko", src: "/stamps/gecko.jpg" },
];

type AdventureFolder = {
  id: string;
  title: string;
  totalDays: number;
  unlockedDays: number;
};

type ServerClockAnchor = {
  serverNowMs: number;
  performanceNowMs: number;
};

function defaultUnlockAt() {
  const tomorrowMorning = new Date();
  tomorrowMorning.setDate(tomorrowMorning.getDate() + 1);
  tomorrowMorning.setHours(9, 0, 0, 0);
  const timezoneOffset = tomorrowMorning.getTimezoneOffset() * 60_000;
  return new Date(tomorrowMorning.getTime() - timezoneOffset)
    .toISOString()
    .slice(0, 16);
}

function formatDate(dateValue?: string | null, timeZone?: string | null) {
  if (!dateValue) return "the scheduled time";
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(dateValue));
}

function messageCharacterLimit(fontSize: FontSize) {
  // The writing column is deliberately narrow to retain the postcard-back layout.
  // Keep the stored text within the space that can be read without scrolling.
  return fontSize === "small" ? 250 : fontSize === "large" ? 145 : 190;
}

function postcardPreviewCopy(unlockRule: UnlockRule) {
  return unlockRule === "date" ? POSTCARD_PREVIEW_COPY.date : POSTCARD_PREVIEW_COPY.arrival;
}

function stampOption(stampId?: string | null) {
  return STAMP_OPTIONS.find((option) => option.id === stampId) ?? STAMP_OPTIONS[0];
}

function formatPostmarkDate(scheduledLocal?: string | null, unlockAt?: string | null) {
  const source = scheduledLocal || unlockAt;
  if (!source) return "ARRIVAL";
  const date = new Date(scheduledLocal ? `${scheduledLocal}Z` : source);
  if (Number.isNaN(date.getTime())) return "ARRIVAL";
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" }).format(date).toUpperCase();
}

function countdownLabel(unlockAt: string | null, clock: ServerClockAnchor | null, tick: number) {
  void tick;
  if (!unlockAt || !clock || typeof performance === "undefined") return null;
  const remainingMs = Date.parse(unlockAt) - (clock.serverNowMs + Math.max(0, performance.now() - clock.performanceNowMs));
  if (remainingMs <= 0) return "Opening shortly";
  const wholeDays = Math.floor(remainingMs / 86_400_000);
  if (wholeDays >= 1) return `${wholeDays} day${wholeDays === 1 ? "" : "s"}`;
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function PostcardMessage({ message }: { message: string }) {
  // Render breaks as elements as well as retaining the CSS white-space rule.
  // This preserves blank lines after saving and returning from the database.
  return <>{message.split(/\r\n?|\n/).map((line, index) => <Fragment key={`${index}-${line}`}>{index > 0 && <br />}{line || "\u00a0"}</Fragment>)}</>;
}

function readableError(error: unknown, fallback: string) {
  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return fallback;
}

function buildAdventureFolders(postcards: Postcard[]) {
  const folders = new Map<string, AdventureFolder>();
  postcards.forEach((postcard) => {
    if (!postcard.adventureId || !postcard.adventureTitle) return;
    const folder = folders.get(postcard.adventureId) ?? {
      id: postcard.adventureId,
      title: postcard.adventureTitle,
      totalDays: 0,
      unlockedDays: 0,
    };
    folder.totalDays += 1;
    if (postcard.isUnlocked) folder.unlockedDays += 1;
    folders.set(folder.id, folder);
  });
  return [...folders.values()];
}

export default function Home() {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [session, setSession] = useState<Session | null>(null);
  const activeUserId = useRef<string | null>(null);
  const citySearchRequestId = useRef(0);
  const [isLoadingSession, setIsLoadingSession] = useState(true);
  const [view, setView] = useState<View>(() => {
    if (typeof window === "undefined") return "memory";
    const savedView = window.sessionStorage.getItem("wish-you-were-active-view");
    return savedView === "create" || savedView === "adventure" || savedView === "memory" || savedView === "map" || savedView === "profile" ? savedView : "memory";
  });
  const [memoryTab, setMemoryTab] = useState<MemoryTab>("received");
  const [activeAdventureId, setActiveAdventureId] = useState<string | null>(null);
  const [postcards, setPostcards] = useState<Postcard[]>([]);
  const [serverClockAnchor, setServerClockAnchor] = useState<ServerClockAnchor | null>(null);
  const [countdownTick, setCountdownTick] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isFlipped, setIsFlipped] = useState(false);
  const [title, setTitle] = useState(DEFAULT_TITLE);
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const [location, setLocation] = useState(DEFAULT_LOCATION);
  const [targetLatitude, setTargetLatitude] = useState<number | null>(null);
  const [targetLongitude, setTargetLongitude] = useState<number | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [unlockRule, setUnlockRule] = useState<UnlockRule>("date");
  const [targetRadiusMeters, setTargetRadiusMeters] = useState(15000);
  const [isFindingCity, setIsFindingCity] = useState(false);
  const [citySearchResults, setCitySearchResults] = useState<CitySearchResult[]>([]);
  const [selectedCityLabel, setSelectedCityLabel] = useState("");
  const [locationCheckStatus, setLocationCheckStatus] = useState("");
  const [fontFamily, setFontFamily] = useState<FontFamily>(DEFAULT_FONT_FAMILY);
  const [fontSize, setFontSize] = useState<FontSize>(DEFAULT_FONT_SIZE);
  const [stampId, setStampId] = useState<StampId>(DEFAULT_STAMP_ID);
  const [recipientName, setRecipientName] = useState("");
  const [recipientUsername, setRecipientUsername] = useState("");
  const [unlockAt, setUnlockAt] = useState(defaultUnlockAt);
  const [scheduledTimezone, setScheduledTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London");
  const [image, setImage] = useState<string | undefined>();
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [notice, setNotice] = useState("");
  const [liveUnlockPostcardId, setLiveUnlockPostcardId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [profileUsername, setProfileUsername] = useState("");
  const [profileNotice, setProfileNotice] = useState("");
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const postcardMessageLimit = messageCharacterLimit(fontSize);

  function resetComposer() {
    setTitle(DEFAULT_TITLE);
    setMessage(DEFAULT_MESSAGE);
    setLocation(DEFAULT_LOCATION);
    setTargetLatitude(null);
    setTargetLongitude(null);
    setUnlockRule("date");
    setTargetRadiusMeters(15000);
    citySearchRequestId.current += 1;
    setCitySearchResults([]);
    setSelectedCityLabel("");
    setFontFamily(DEFAULT_FONT_FAMILY);
    setFontSize(DEFAULT_FONT_SIZE);
    setStampId(DEFAULT_STAMP_ID);
    setRecipientName("");
    setRecipientUsername("");
    setUnlockAt(defaultUnlockAt());
    setScheduledTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London");
    setImage(undefined);
    setImageFile(null);
  }

  useEffect(() => {
    const timer = window.setInterval(() => setCountdownTick((current) => current + 1), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  function changeUnlockRule(nextRule: UnlockRule) {
    const currentCopy = postcardPreviewCopy(unlockRule);
    const nextCopy = postcardPreviewCopy(nextRule);
    if (title === currentCopy.title) setTitle(nextCopy.title);
    if (message === currentCopy.message) setMessage(nextCopy.message.slice(0, messageCharacterLimit(fontSize)));
    if ((unlockRule === "date") !== (nextRule === "date")) {
      citySearchRequestId.current += 1;
      setIsFindingCity(false);
      setTargetLatitude(null);
      setTargetLongitude(null);
      setCitySearchResults([]);
      setSelectedCityLabel("");
    }
    setUnlockRule(nextRule);
  }

  const loadProfile = useCallback(async (userId: string) => {
    const { data, error } = await supabase
      .from("profiles")
      .select("display_name, username")
      .eq("user_id", userId)
      .maybeSingle();
    if (!error) {
      setProfileName(data?.display_name ?? "");
      setProfileUsername(data?.username ?? "");
    }
  }, [supabase]);

  const loadPostcards = useCallback(async () => {
    const { data, error } = await supabase.rpc("get_my_postcards");
    if (error) {
      setNotice(`Could not load postcards: ${error.message}`);
      return;
    }

    const rows = (data ?? []) as unknown as PostcardRow[];
    const serverNow = rows[0]?.server_now ? Date.parse(rows[0].server_now) : Number.NaN;
    if (!Number.isNaN(serverNow) && typeof performance !== "undefined") {
      setServerClockAnchor({ serverNowMs: serverNow, performanceNowMs: performance.now() });
    }
    const cards = await Promise.all(
      rows.map(async (row) => {
        let imageUrl: string | undefined;
        if (row.image_path) {
          const { data: signedImage } = await supabase.storage
            .from("postcard-images")
            .createSignedUrl(row.image_path, 60 * 30);
          imageUrl = signedImage?.signedUrl;
        }
        return {
          id: row.id,
          title: row.title,
          recipientName: row.recipient_name,
          message: row.message,
          location: row.location,
          senderName: row.sender_name?.trim() || undefined,
          fontFamily: row.font_family ?? DEFAULT_FONT_FAMILY,
          fontSize: row.font_size ?? DEFAULT_FONT_SIZE,
          stampId: row.stamp_id ?? DEFAULT_STAMP_ID,
          adventureId: row.adventure_id ?? undefined,
          adventureTitle: row.adventure_title ?? undefined,
          adventureDay: row.adventure_day ?? undefined,
          targetLatitude: row.target_latitude == null ? undefined : Number(row.target_latitude),
          targetLongitude: row.target_longitude == null ? undefined : Number(row.target_longitude),
          unlockRule: row.unlock_rule ?? "date",
          targetRadiusMeters: row.target_radius_meters ?? 15000,
          unlockAt: row.unlock_at,
          scheduledLocal: row.scheduled_local,
          scheduledTimezone: row.scheduled_timezone,
          image: imageUrl,
          isUnlocked: row.is_unlocked,
          isDateEligible: row.is_date_eligible,
          isRecipient: row.is_recipient,
          isPinned: row.is_pinned,
          isHidden: row.is_hidden,
        } satisfies Postcard;
      }),
    );

    setPostcards(cards);
    setSelectedId((current) => current ?? cards.find((card) => !card.isHidden)?.id ?? null);
  }, [supabase]);

  useEffect(() => {
    let isMounted = true;
    const sessionTimeout = window.setTimeout(() => {
      if (!isMounted) return;
      // Never leave someone on a permanent loading screen if a browser, network,
      // or expired-session lock delays Supabase Auth initialisation.
      setIsLoadingSession(false);
      setLoginError("We could not restore your session. Please sign in again.");
    }, 6_000);

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!isMounted) return;
      window.clearTimeout(sessionTimeout);
      if (error) setLoginError("We could not restore your session. Please sign in again.");
      setSession(data.session);
      activeUserId.current = data.session?.user.id ?? null;
      setIsLoadingSession(false);
      if (data.session) {
        void loadPostcards();
        void loadProfile(data.session.user.id);
      }
    }).catch(() => {
      if (!isMounted) return;
      window.clearTimeout(sessionTimeout);
      setIsLoadingSession(false);
      setLoginError("We could not restore your session. Please sign in again.");
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      const nextUserId = nextSession?.user.id ?? null;
      if (activeUserId.current !== nextUserId) {
        resetComposer();
      }
      activeUserId.current = nextUserId;
      setSession(nextSession);
      setPostcards([]);
      setSelectedId(null);
      if (nextSession) {
        void loadPostcards();
        void loadProfile(nextSession.user.id);
      } else {
        setProfileName("");
        setProfileUsername("");
      }
    });

    return () => {
      isMounted = false;
      window.clearTimeout(sessionTimeout);
      listener.subscription.unsubscribe();
    };
  }, [loadPostcards, loadProfile, supabase]);

  useEffect(() => {
    window.sessionStorage.setItem("wish-you-were-active-view", view);
  }, [view]);

  const visiblePostcards = postcards.filter((postcard) => !postcard.isHidden);
  const memoryPostcards = visiblePostcards.filter((postcard) => memoryTab === "received" ? postcard.isRecipient : !postcard.isRecipient);
  const effectiveSelectedId = selectedId && memoryPostcards.some((postcard) => postcard.id === selectedId)
    ? selectedId
    : memoryPostcards[0]?.id ?? null;
  const selectedPostcard = memoryPostcards.find((postcard) => postcard.id === effectiveSelectedId);
  const adventureFolders = buildAdventureFolders(memoryPostcards);
  const cardsForList = memoryPostcards
    .filter((postcard) => activeAdventureId ? postcard.adventureId === activeAdventureId : !postcard.adventureId)
    .sort((a, b) => activeAdventureId ? (a.adventureDay ?? 0) - (b.adventureDay ?? 0) : Number(b.isPinned) - Number(a.isPinned));
  function handleRealtimeUnlock(postcardId: string) {
    const updatedPostcard = postcards.find((postcard) => postcard.id === postcardId);
    const isFullUnlockEvent = updatedPostcard?.unlockRule !== "both";
    const isVisibleInRecipientInbox = view === "memory"
      && memoryTab === "received"
      && cardsForList.some((postcard) => postcard.id === postcardId);

    setPostcards((current) => current.map((postcard) => {
      if (postcard.id !== postcardId) return postcard;
      return postcard.unlockRule === "both"
        ? { ...postcard, isDateEligible: true }
        : { ...postcard, isUnlocked: true, isDateEligible: true };
    }));

    if (isFullUnlockEvent && !isVisibleInRecipientInbox) {
      setLiveUnlockPostcardId(postcardId);
    }

    // Reload the authoritative Memory Box data in the background. The immediate
    // state change above preserves the existing reveal interaction for the card.
    void loadPostcards();
  }
  usePostcardSubscription({
    supabase,
    recipientId: session?.user.id,
    enabled: Boolean(session),
    onPostcardUnlocked: handleRealtimeUnlock,
  });
  const mappedPostcards = useMemo(
    () => postcards.filter((postcard) => postcard.isRecipient && postcard.isUnlocked && postcard.targetLatitude != null && postcard.targetLongitude != null),
    [postcards],
  );
  const handleMapPostcardSelect = useCallback((id: string) => {
    setSelectedId(id);
    setView("memory");
  }, []);

  function useCurrentLocationForPostcard() {
    if (!navigator.geolocation) {
      setNotice("This browser does not support location access.");
      return;
    }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setTargetLatitude(position.coords.latitude);
        setTargetLongitude(position.coords.longitude);
        setNotice("Location pin added. The recipient will only see it after the postcard unlocks.");
        setIsLocating(false);
      },
      () => {
        setNotice("We could not access your location. You can still send the postcard without a map pin.");
        setIsLocating(false);
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  }

  async function findCityForPostcard() {
    if (!location.trim()) {
      setNotice("Enter the city name in Memory place before searching.");
      return;
    }
    setTargetLatitude(null);
    setTargetLongitude(null);
    setSelectedCityLabel("");
    setCitySearchResults([]);
    setIsFindingCity(true);
    const requestId = ++citySearchRequestId.current;
    try {
      const response = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(location.trim())}`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("City search is temporarily unavailable.");
      const result = (await response.json()) as CitySearchResult[];
      if (requestId !== citySearchRequestId.current) return;
      if (result.length === 0) {
        setCitySearchResults([]);
        setNotice("We could not find that city. Try including its country, for example ‘Paris, France’.");
        return;
      }
      setCitySearchResults(result);
      setNotice("Choose the matching place from the list before sealing the postcard.");
    } catch (error) {
      if (requestId === citySearchRequestId.current) {
        setNotice(readableError(error, "Could not find that city."));
      }
    } finally {
      if (requestId === citySearchRequestId.current) setIsFindingCity(false);
    }
  }

  function chooseCityForPostcard(placeId: number) {
    const city = citySearchResults.find((result) => result.place_id === placeId);
    if (!city) return;
    setTargetLatitude(Number(city.lat));
    setTargetLongitude(Number(city.lon));
    setSelectedCityLabel(city.display_name);
    setCitySearchResults([]);
    setNotice(`City pin saved: ${city.display_name}.`);
  }

  function checkPostcardLocation(postcard: Postcard) {
    if (!navigator.geolocation) {
      setLocationCheckStatus("This browser does not support location checks.");
      return;
    }
    setLocationCheckStatus("Checking your location…");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        void (async () => {
          const { data, error } = await supabase.rpc("verify_postcard_location", {
            p_postcard_id: postcard.id,
            p_latitude: position.coords.latitude,
            p_longitude: position.coords.longitude,
            p_accuracy_meters: position.coords.accuracy,
          });
          if (error) {
            setLocationCheckStatus(`We could not verify this location: ${error.message}`);
            return;
          }
          if (data === true) {
            setLocationCheckStatus("Location confirmed. This postcard will stay unlocked on every device.");
            await loadPostcards();
          } else {
            setLocationCheckStatus(`You are not in the unlock area yet. Try again when you arrive in ${postcard.location}.`);
          }
        })();
      },
      () => setLocationCheckStatus("We could not access your location. Please allow location permission and try again."),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  }

  function handleImageChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      setNotice("Please choose an image smaller than 6 MB for the demo.");
      return;
    }
    const reader = new FileReader();
    reader.addEventListener("load", () => setImage(String(reader.result)));
    reader.readAsDataURL(file);
    setImageFile(file);
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    if (!recipientUsername.trim()) {
      setNotice("Enter the recipient's username before sealing the postcard.");
      return;
    }
    if (message.trim().length > postcardMessageLimit) {
      setNotice(`Please keep your message within ${postcardMessageLimit} characters for this text size.`);
      return;
    }
    if (unlockRule !== "date" && (targetLatitude == null || targetLongitude == null)) {
      setNotice("Choose a city before saving a location-based postcard.");
      return;
    }
    setNotice("");
    setIsSaving(true);

    let imagePath: string | null = null;
    try {
      if (imageFile) {
        const safeName = imageFile.name.replace(/[^a-zA-Z0-9._-]/g, "-");
        imagePath = `${session.user.id}/${crypto.randomUUID()}-${safeName}`;
        const { error: uploadError } = await supabase.storage
          .from("postcard-images")
          .upload(imagePath, imageFile, { cacheControl: "3600", upsert: false });
        if (uploadError) throw uploadError;
      }

      const { data: postcardId, error } = await supabase.rpc("create_postcard_for_username", {
        p_recipient_username: recipientUsername.trim(),
        p_recipient_name: recipientName.trim(),
        p_title: title.trim(),
        p_message: message.trim(),
        p_location: location.trim(),
        p_font_family: fontFamily,
        p_font_size: fontSize,
        p_image_path: imagePath,
        p_unlock_rule: unlockRule,
        p_target_radius_meters: targetRadiusMeters,
        p_target_latitude: targetLatitude,
        p_target_longitude: targetLongitude,
        p_scheduled_local: unlockRule === "location" ? null : unlockAt,
        p_scheduled_timezone: unlockRule === "location" ? null : scheduledTimezone,
      });
      if (error) throw error;
      if (!postcardId) throw new Error("The postcard was created, but its identifier was not returned.");
      const { error: stampError } = await supabase.rpc("set_postcard_stamp", {
        p_postcard_id: postcardId,
        p_stamp_id: stampId,
      });
      if (stampError) throw stampError;

      setNotice("Postcard sealed. Sign in as the recipient to see its locked state.");
      setImage(undefined);
      setImageFile(null);
      await loadPostcards();
      setView("memory");
    } catch (error) {
      setNotice(`Could not save the postcard: ${readableError(error, "an unexpected error occurred.")}`);
    } finally {
      setIsSaving(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    setProfileNotice("");
    setIsSavingProfile(true);
    try {
      const { error } = await supabase.rpc("update_my_profile", {
        p_display_name: profileName.trim(),
        p_username: profileUsername,
      });
      if (error) throw error;
      await loadPostcards();
      setProfileUsername(profileUsername.trim().toLowerCase());
      setProfileNotice("Your profile has been saved.");
    } catch (error) {
      setProfileNotice(`Could not save your profile: ${readableError(error, "an unexpected error occurred.")}`);
    } finally {
      setIsSavingProfile(false);
    }
  }

  async function updatePreference(postcard: Postcard, updates: Pick<Postcard, "isPinned" | "isHidden">) {
    if (!session || !postcard.isRecipient) return;
    const { error } = await supabase.from("postcard_preferences").upsert({
      postcard_id: postcard.id,
      owner_id: session.user.id,
      is_pinned: updates.isPinned,
      is_hidden: updates.isHidden,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      setNotice(`Could not update this memory: ${error.message}`);
      return;
    }
    await loadPostcards();
  }

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginError("");
    setIsLoggingIn(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: loginEmail.trim(),
      password: loginPassword,
    });
    if (error) setLoginError(error.message);
    setIsLoggingIn(false);
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    setView("memory");
    setNotice("");
  }

  if (isLoadingSession) {
    return <main className="loading-screen"><span className="brand-mark" aria-hidden="true">✦</span><p>Preparing your memories…</p></main>;
  }

  if (!session) {
    return (
      <main className="login-shell">
        <section className="login-story">
          <p className="eyebrow">Wish You Were</p>
          <h1>Send a little piece of where you are.</h1>
          <p>Private postcards for the people you wish could be there with you.</p>
          <div className="login-postcard" aria-hidden="true"><span>✦</span><b>somewhere<br />beautiful</b><em>with love</em></div>
        </section>
        <form className="login-card" onSubmit={handleSignIn}>
          <span className="brand-mark" aria-hidden="true">✦</span>
          <h2>Welcome back</h2>
          <p>Sign in with one of the two demo accounts you created in Supabase.</p>
          <label>Email<input type="email" autoComplete="email" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} required /></label>
          <label>Password<input type="password" autoComplete="current-password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} required /></label>
          <button className="primary-button" disabled={isLoggingIn} type="submit">{isLoggingIn ? "Signing in…" : "Enter your memory box"} <span aria-hidden="true">→</span></button>
          {loginError && <p className="notice error" role="alert">{loginError}</p>}
        </form>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => setView("create")}><span className="brand-mark" aria-hidden="true">✦</span><span>Wish You Were</span></button>
        <nav aria-label="Main navigation">
          <button className={view === "memory" ? "nav-link active" : "nav-link"} onClick={() => setView("memory")}>Memory box</button>
          <button className={view === "create" ? "nav-link active" : "nav-link"} onClick={() => setView("create")}>Send a postcard</button>
          <button className={view === "adventure" ? "nav-link active" : "nav-link"} onClick={() => setView("adventure")}>Create a quest</button>
          <button className={view === "map" ? "nav-link active" : "nav-link"} onClick={() => setView("map")}>Memory map</button>
        </nav>
        <div className="account-menu">
          <button className="role-switch account-menu-button" onClick={() => setIsAccountMenuOpen((open) => !open)} aria-expanded={isAccountMenuOpen} aria-controls="account-menu-options" aria-label="Open account menu"><span className="avatar">{(profileName.trim() || session.user.email)?.[0]?.toUpperCase() ?? "W"}</span></button>
          {isAccountMenuOpen && <div id="account-menu-options" className="account-menu-options" role="menu"><button role="menuitem" onClick={() => { setView("profile"); setIsAccountMenuOpen(false); }}>Profile</button><button role="menuitem" onClick={() => { setIsAccountMenuOpen(false); void handleSignOut(); }}>Sign out</button></div>}
        </div>
      </header>
      {liveUnlockPostcardId && <div className="live-unlock-toast" role="status">
        <span>A postcard just unlocked!</span>
        <button onClick={() => { setView("memory"); setMemoryTab("received"); setActiveAdventureId(null); setSelectedId(liveUnlockPostcardId); setIsFlipped(false); setLiveUnlockPostcardId(null); }}>Open it <span aria-hidden="true">→</span></button>
      </div>}

      <div hidden={view !== "adventure"}>
        <AdventureComposer
          key={session.user.id}
          session={session}
          supabase={supabase}
          senderName={profileName}
          onCreated={async () => {
            await loadPostcards();
            setActiveAdventureId(null);
            setView("memory");
            setNotice("Quest sealed. Its daily postcards are now held together in the recipient’s Memory Box.");
          }}
        />
      </div>
      {view === "profile" ? (
        <section className="creation-layout" aria-labelledby="profile-heading">
          <div className="creation-intro">
            <p className="eyebrow">Your account</p>
            <h1 id="profile-heading">Your profile</h1>
            <p className="intro-copy">Choose the name your recipient sees and the unique username people use to send you postcards. Your sign-in email stays private.</p>
          </div>
          <form className="composer" onSubmit={saveProfile}>
            <div className="composer-heading"><span className="step">01</span><div><h2>Your details</h2><p>Private to your postcards and Secret Missions</p></div></div>
            <label>Display name<input value={profileName} onChange={(event) => setProfileName(event.target.value)} maxLength={80} autoComplete="name" placeholder="e.g. Mum, Alex, or Auntie Jo" /></label>
            <p className="field-hint">This name appears to your postcard recipients and in their Memory Box.</p>
            <label>Username<input value={profileUsername} onChange={(event) => setProfileUsername(event.target.value.toLowerCase())} minLength={3} maxLength={24} pattern="[a-z0-9][a-z0-9_-]{2,23}" autoComplete="username" placeholder="e.g. alex-travels" required /></label>
            <p className="field-hint">3–24 lowercase letters, numbers, hyphens, or underscores. People use this instead of your email address.</p>
            <button className="primary-button" disabled={isSavingProfile} type="submit">{isSavingProfile ? "Saving profile…" : "Save profile"} <span aria-hidden="true">→</span></button>
            {profileNotice && <p className="notice" role="status">{profileNotice}</p>}
          </form>
        </section>
      ) : view === "create" ? (
        <section className="creation-layout" aria-labelledby="create-heading">
          <div className="creation-intro">
            <p className="eyebrow">A small moment, saved for later</p>
            <h1 id="create-heading">Send a postcard</h1>
            <p className="intro-copy">Write a postcard today, then choose when or where it unlocks. Share your memories from places you’ve been or travel through time to be there for what’s still to come.</p>
            <div className="promise-card"><span aria-hidden="true">♡</span><p><strong>Private by design.</strong> Your postcard is only visible to you and the recipient username you choose.</p></div>
          </div>

          <form className="composer" onSubmit={handleCreate}>
            <div className="composer-heading"><span className="step">01</span><div><h2>Make a postcard</h2><p>From {profileName.trim() || session.user.email}</p></div></div>
            <label className="image-dropzone">
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleImageChange} />
              {image ? <img src={image} alt="Selected postcard front" /> : <><span className="image-icon" aria-hidden="true">⌁</span><strong>Add a travel photo</strong><small>JPG, PNG or WebP, up to 6 MB</small></>}
            </label>
            <div className="field-grid">
              <label>Recipient name<input value={recipientName} onChange={(event) => setRecipientName(event.target.value)} required maxLength={80} /></label>
              <label>Recipient username<input value={recipientUsername} onChange={(event) => setRecipientUsername(event.target.value.toLowerCase())} required minLength={3} maxLength={24} pattern="[a-z0-9][a-z0-9_-]{2,23}" autoComplete="off" placeholder="e.g. alex-travels" /></label>
            </div>
            <div className="field-grid">
              <label>Postcard title<input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={70} /></label>
              <label>Memory place<input value={location} onChange={(event) => { citySearchRequestId.current += 1; setIsFindingCity(false); setLocation(event.target.value); setTargetLatitude(null); setTargetLongitude(null); setSelectedCityLabel(""); setCitySearchResults([]); }} required maxLength={70} /></label>
            </div>
            <fieldset className="unlock-rule-controls"><legend>Unlock rule</legend><div className="style-options" role="group" aria-label="Postcard unlock rule"><button type="button" className={unlockRule === "date" ? "style-choice selected" : "style-choice"} onClick={() => changeUnlockRule("date")}>Date only</button><button type="button" className={unlockRule === "location" ? "style-choice selected" : "style-choice"} onClick={() => changeUnlockRule("location")}>City only</button><button type="button" className={unlockRule === "both" ? "style-choice selected" : "style-choice"} onClick={() => changeUnlockRule("both")}>Date + city</button></div></fieldset>
            {unlockRule !== "location" && <div className="field-grid"><label>Unlock date and time<input type="datetime-local" value={unlockAt} onChange={(event) => setUnlockAt(event.target.value)} required /></label><label>Unlock time zone<input value={scheduledTimezone} onChange={(event) => setScheduledTimezone(event.target.value)} list="schedule-timezones" required /><datalist id="schedule-timezones"><option value="Europe/London" /><option value="Europe/Paris" /><option value="America/New_York" /><option value="America/Los_Angeles" /><option value="Asia/Tokyo" /><option value="Australia/Sydney" /></datalist></label></div>}
            <div className="location-pin-control">
              <div>
                <strong>{unlockRule === "date" ? <>Add a Memory Map pin <span>(optional)</span></> : <>Choose unlock city</>}</strong>
                <p>{targetLatitude != null ? `Pinned to ${selectedCityLabel || `${targetLatitude.toFixed(4)}, ${targetLongitude?.toFixed(4)}`}` : unlockRule === "date" ? "Use the sender’s current location. The receiver sees it only after unlock." : "Enter a city above, find it, then choose the matching place."}</p>
                {unlockRule !== "date" && <small>City search sends the place name to OpenStreetMap only when you press Find city.</small>}
                {unlockRule !== "date" && citySearchResults.length > 0 && <label className="city-result-picker">Matching places<select defaultValue="" onChange={(event) => chooseCityForPostcard(Number(event.target.value))}><option value="" disabled>Choose the correct city…</option>{citySearchResults.map((result) => <option key={result.place_id} value={result.place_id}>{result.display_name}</option>)}</select></label>}
              </div>
              <div className="location-actions">
                {unlockRule === "date" ? <button type="button" className="location-button" onClick={useCurrentLocationForPostcard} disabled={isLocating}>{isLocating ? "Locating…" : targetLatitude != null ? "Update pin" : "Use my location"}</button> : <><button type="button" className="location-button" onClick={() => void findCityForPostcard()} disabled={isFindingCity}>{isFindingCity ? "Finding…" : targetLatitude != null ? "Update city" : "Find city"}</button><label className="radius-select">Unlock area<select value={targetRadiusMeters} onChange={(event) => setTargetRadiusMeters(Number(event.target.value))}><option value={5000}>5 km</option><option value={15000}>15 km</option><option value={25000}>25 km</option></select></label></>}
              </div>
            </div>
            <label>Message <span className="character-count">{message.length}/{postcardMessageLimit}</span><textarea value={message} onChange={(event) => setMessage(event.target.value.slice(0, postcardMessageLimit))} required maxLength={postcardMessageLimit} rows={5} /></label>
            <fieldset className="writing-controls">
              <legend>Writing style</legend>
              <div className="style-options" role="group" aria-label="Postcard font">
                <button type="button" className={fontFamily === "classic" ? "style-choice selected" : "style-choice"} onClick={() => setFontFamily("classic")}>Classic</button>
                <button type="button" className={fontFamily === "typewriter" ? "style-choice selected typewriter-choice" : "style-choice typewriter-choice"} onClick={() => setFontFamily("typewriter")}>Typewriter</button>
                <button type="button" className={fontFamily === "handwritten" ? "style-choice selected handwritten-choice" : "style-choice handwritten-choice"} onClick={() => setFontFamily("handwritten")}>Handwritten</button>
              </div>
              <div className="stamp-picker" role="group" aria-label="Postcard stamp">
                <span>Choose a stamp</span>
                <div className="stamp-options">{STAMP_OPTIONS.map((option) => <button key={option.id} type="button" className={stampId === option.id ? "stamp-choice selected" : "stamp-choice"} onClick={() => setStampId(option.id)} aria-pressed={stampId === option.id}><img src={option.src} alt="" /><span>{option.label}</span></button>)}</div>
              </div>
              <div className="size-options" role="group" aria-label="Postcard font size">
                <span>Text size</span>
                <button type="button" className={fontSize === "small" ? "size-choice selected" : "size-choice"} onClick={() => { setFontSize("small"); setMessage((current) => current.slice(0, messageCharacterLimit("small"))); }}>A</button>
                <button type="button" className={fontSize === "medium" ? "size-choice selected" : "size-choice"} onClick={() => { setFontSize("medium"); setMessage((current) => current.slice(0, messageCharacterLimit("medium"))); }}>A</button>
                <button type="button" className={fontSize === "large" ? "size-choice selected" : "size-choice"} onClick={() => { setFontSize("large"); setMessage((current) => current.slice(0, messageCharacterLimit("large"))); }}>A</button>
              </div>
            </fieldset>
            <section className="composer-preview" aria-labelledby="preview-heading">
              <div className="preview-heading"><span className="step">02</span><div><h3 id="preview-heading">Finished postcard preview</h3><p>This is the same layout your recipient will open</p></div></div>
              <div className="composer-postcard-preview">
                <img className="postage-stamp" src={stampOption(stampId).src} alt="" />
                <span className="postmark"><strong>Wish You Were</strong><small>{location || "Somewhere"}</small><small>{formatPostmarkDate(unlockAt)}</small></span>
                <span className={`handwriting postcard-font-${fontFamily} postcard-size-${fontSize}${message.length > 240 ? " postcard-density-compact" : ""}`}><PostcardMessage message={message || postcardPreviewCopy(unlockRule).message} /></span>
                <span className="divider" />
                <span className="back-address">{profileName || location || "somewhere special"}</span>
              </div>
            </section>
            <p className="field-hint">{unlockRule === "date" ? "The recipient can browse their Memory Box at any time, but its contents are only revealed after this time passes on the server." : unlockRule === "location" ? "The postcard can be opened only after the recipient checks in from the selected city." : "The postcard opens only after its date/time has passed and the recipient checks in from the selected city."}</p>
            <button className="primary-button" disabled={isSaving} type="submit">{isSaving ? "Sealing postcard…" : "Seal postcard"} <span aria-hidden="true">→</span></button>
            {notice && <p className="notice" role="status">{notice}</p>}
          </form>
        </section>
      ) : view === "memory" ? (
        <section className="memory-layout" aria-labelledby="memory-heading">
          <div className="memory-heading">
            <div><p className="eyebrow">Your memory box</p><h1 id="memory-heading">Wish I was...</h1><p>Reminisce over the postcards you’ve sent and received.</p><div className="memory-tabs" role="tablist" aria-label="Memory Box ownership"><button role="tab" aria-selected={memoryTab === "received"} className={memoryTab === "received" ? "memory-tab selected" : "memory-tab"} onClick={() => { setMemoryTab("received"); setActiveAdventureId(null); setSelectedId(null); }}>Received</button><button role="tab" aria-selected={memoryTab === "sent"} className={memoryTab === "sent" ? "memory-tab selected" : "memory-tab"} onClick={() => { setMemoryTab("sent"); setActiveAdventureId(null); setSelectedId(null); }}>Sent</button></div></div>
            <div className="memory-actions"><button className="text-button" onClick={() => void loadPostcards()}>Refresh unlocks</button><button className="secondary-button" onClick={() => setView("adventure")}>+ Create a quest</button><button className="secondary-button" onClick={() => setView("create")}>+ Postcard</button></div>
          </div>
          {notice && <p className="notice page-notice" role="status">{notice}</p>}
          <div className="memory-content">
            <aside className="postcard-list" aria-label="Postcards">
              <div className="list-topline"><span>{memoryPostcards.length} memories</span><span className="pin-label">⌖ Pinned first</span></div>
              {adventureFolders.length > 0 && <div className="mission-folders">
                <p className="folder-label">Quests</p>
                {adventureFolders.map((folder) => <button key={folder.id} className={activeAdventureId === folder.id ? "mission-folder selected" : "mission-folder"} onClick={() => { setActiveAdventureId(folder.id); setSelectedId(memoryPostcards.filter((postcard) => postcard.adventureId === folder.id).sort((a, b) => (a.adventureDay ?? 0) - (b.adventureDay ?? 0))[0]?.id ?? null); setIsFlipped(false); }}>
                  <span className="folder-emblem" aria-hidden="true">⌁</span><span><strong>{folder.title}</strong><small>{folder.unlockedDays} of {folder.totalDays} mission days ready</small></span><span aria-hidden="true">→</span>
                </button>)}
              </div>}
              {activeAdventureId && <button className="show-all-button" onClick={() => { setActiveAdventureId(null); setSelectedId(memoryPostcards.find((postcard) => !postcard.adventureId)?.id ?? null); }}>← All other memories</button>}
              {cardsForList.length === 0 ? <p className="empty-list">{activeAdventureId ? "This mission is tucked away for now." : "No individual postcards yet. A little surprise may be on its way."}</p> : cardsForList.map((postcard) => {
                const locked = !postcard.isUnlocked;
                return <button key={postcard.id} className={postcard.id === selectedPostcard?.id ? "memory-item selected" : "memory-item"} onClick={() => { setSelectedId(postcard.id); setIsFlipped(false); }}>
                  <span className="mini-art" style={postcard.image ? { backgroundImage: `url(${postcard.image})` } : undefined}>{!postcard.image && "✦"}</span>
                  <span><strong>{postcard.adventureDay ? `Day ${postcard.adventureDay}: ` : ""}{postcard.title}{postcard.senderName ? ` — ${postcard.senderName}` : ""}</strong><small>{locked ? postcard.unlockRule === "location" ? "Locked until you arrive" : `Locked until ${formatDate(postcard.unlockAt, postcard.scheduledTimezone)}` : postcard.unlockRule === "location" ? "Opened after check-in" : `Opened ${formatDate(postcard.unlockAt, postcard.scheduledTimezone)}`}</small></span>
                  {locked ? <span className="lock" aria-label="Locked">⌑</span> : postcard.isPinned ? <span className="lock" aria-label="Pinned">⌖</span> : null}
                </button>;
              })}
            </aside>
            {selectedPostcard && <article className="reveal-area">
              {!selectedPostcard.isUnlocked ? <div className="locked-card"><div className="stamp">WISH YOU WERE<br /><span>KEEP SAFE</span></div><span className="sealed-for">sealed for<br /><strong>{selectedPostcard.isRecipient ? "you" : selectedPostcard.recipientName}</strong></span><span className="large-lock" aria-hidden="true">⌑</span><p className="eyebrow">A postcard is waiting</p><h2>{selectedPostcard.title}</h2><p>{selectedPostcard.unlockRule === "date" ? <>This memory will open on <strong>{formatDate(selectedPostcard.unlockAt, selectedPostcard.scheduledTimezone)}</strong>.</> : selectedPostcard.unlockRule === "location" ? <>This memory opens when you arrive in <strong>{selectedPostcard.location}</strong>.</> : selectedPostcard.isDateEligible ? <>The time is right—now check in from <strong>{selectedPostcard.location}</strong> to open it.</> : <>This memory opens on <strong>{formatDate(selectedPostcard.unlockAt, selectedPostcard.scheduledTimezone)}</strong> after you arrive in {selectedPostcard.location}.</>}</p>{selectedPostcard.unlockRule !== "location" && !selectedPostcard.isDateEligible && countdownLabel(selectedPostcard.unlockAt, serverClockAnchor, countdownTick) && <p className="unlock-countdown" aria-live="polite"><span>Opens in</span>{countdownLabel(selectedPostcard.unlockAt, serverClockAnchor, countdownTick)}</p>}{selectedPostcard.isRecipient && selectedPostcard.unlockRule !== "date" && (selectedPostcard.unlockRule === "location" || selectedPostcard.isDateEligible) && <><button className="location-check-button" onClick={() => checkPostcardLocation(selectedPostcard)}>Check my location</button><small className="location-privacy-note">Your browser shares one reading for this check. We keep only the successful check-in, not your current coordinates.</small>{locationCheckStatus && <p className="location-check-status" role="status">{locationCheckStatus}</p>}</>}<div className="address-lines"><span>To: {selectedPostcard.isRecipient ? "you" : "your recipient"}</span><span>{selectedPostcard.location}</span></div></div> : <>
                <button className={isFlipped ? "postcard flipped" : "postcard"} onClick={() => setIsFlipped((current) => !current)} aria-label={isFlipped ? "Show postcard front" : "Turn postcard over to read message"}>
                  <span className="postcard-inner"><span className={selectedPostcard.adventureDay ? "postcard-front mission-front" : "postcard-front"} style={selectedPostcard.image ? { backgroundImage: `url(${selectedPostcard.image})` } : undefined}>{!selectedPostcard.image && (selectedPostcard.adventureDay ? <span className="default-art mission-art"><i>⌁</i><b>MISSION<br />DAY {selectedPostcard.adventureDay}</b><em>{selectedPostcard.adventureTitle}</em></span> : <span className="default-art"><i>✦</i><b>Wish<br />You Were</b><em>somewhere beautiful</em></span>)}<span className="front-caption">{selectedPostcard.location}</span><span className="turn-prompt">Tap to turn ↗</span></span><span className="postcard-back"><img className="postage-stamp" src={stampOption(selectedPostcard.stampId).src} alt="" /><span className="postmark"><strong>Wish You Were</strong><small>{selectedPostcard.location}</small><small>{formatPostmarkDate(selectedPostcard.scheduledLocal, selectedPostcard.unlockAt)}</small></span><span className={`handwriting postcard-font-${selectedPostcard.fontFamily} postcard-size-${selectedPostcard.fontSize}${selectedPostcard.message.length > 240 ? " postcard-density-compact" : ""}`}><PostcardMessage message={selectedPostcard.message} /></span><span className="divider" /><span className="back-address">{selectedPostcard.senderName || selectedPostcard.location}</span></span></span>
                  <span className="postcard-sparkles" aria-hidden="true"><i>✦</i><i>✧</i><i>✦</i><i>✧</i><i>✦</i></span>
                </button>
                {isFlipped && <p className="memory-keep-moment" role="status">✦ Kept safe in your Memory Box</p>}
                <div className="reveal-actions"><div><p className="eyebrow">Unlocked memory</p><h2>{selectedPostcard.title}</h2></div>{selectedPostcard.isRecipient && <div className="icon-actions"><button className={selectedPostcard.isPinned ? "icon-button selected" : "icon-button"} onClick={() => void updatePreference(selectedPostcard, { isPinned: !selectedPostcard.isPinned, isHidden: false })} aria-label="Pin postcard" title={selectedPostcard.isPinned ? "Unpin postcard" : "Pin postcard"}>⌖</button><button className="icon-button" onClick={() => { void updatePreference(selectedPostcard, { isPinned: selectedPostcard.isPinned, isHidden: true }); setSelectedId(memoryPostcards.find((postcard) => postcard.id !== selectedPostcard.id)?.id ?? null); }} aria-label="Hide postcard" title="Hide postcard">◌</button></div>}</div>
              </>}
            </article>}
          </div>
        </section>
      ) : view === "map" ? (
        <section className="map-layout" aria-labelledby="map-heading">
          <div className="map-heading"><div><p className="eyebrow">Your travelled memories</p><h1 id="map-heading">Memory map</h1><p>Only places linked to postcards you have already unlocked appear here.</p></div><button className="secondary-button" onClick={() => setView("memory")}>Memory box</button></div>
          {mappedPostcards.length === 0 ? <div className="map-empty"><span aria-hidden="true">⌁</span><h2>Your map is waiting for its first memory.</h2><p>When an unlocked postcard has a location pin, it will appear here—never your live location.</p></div> : <MemoryMap postcards={mappedPostcards} onSelectPostcard={handleMapPostcardSelect} />}
        </section>
      ) : null}
    </main>
  );
}

type AdventureComposerProps = {
  session: Session;
  supabase: SupabaseClient;
  senderName: string;
  onCreated: () => Promise<void>;
};

type MissionDraft = { templateDay: number; title: string; message: string };
const MISSION_MESSAGE_LIMIT = 370;

const MISSION_TEMPLATES: Record<number, Omit<MissionDraft, "templateDay">> = {
  1: { title: "AGENT, YOU’VE BEEN ACTIVATED.", message: "Dear Agent,\n\nGo unnoticed: pick up a local phrase, order like a local, move like you belong there. The best agents are invisible. Trust your instincts over the map, the city is watching you as closely as you're about to watch it.\n\n-Handler Grey" },
  2: { title: "INTEL UPDATE: YOU ARE NOT ALONE.", message: "Dear Agent,\n\nA figure has been spotted nearby. Collar up, always half-turned away, never in the same place for long. Older than you might expect. Walks like they belong. We're calling them The Stranger. Watch closely. Do not approach.\n\n-Handler Grey" },
  3: { title: "GATHER INTELLIGENCE", message: "Dear agent,\n\nSomeone is leaving breadcrumbs, capture them before nightfall:\n\nA mysteriously shaped shadow\nAn object left where it shouldn't be\nA hidden side-street\nA brightly painted door\nA public clock (time is key, apparently)\n\nReturn your evidence via postcard, and be subtle. The Stranger already knows you're looking.\n\n-Handler Grey" },
  4: { title: "UNDERSTAND THEM TO OUTSMART THEM.", message: "Dear Agent,\n\nAsk around. Find a shopkeeper, a local guide, or anyone who's been here long enough to remember The Stranger. Look into the history of this place, there's a nearby statue that means something to them, though no one will say exactly what. Find it. Uncover its relevance.\n\n-Handler Grey" },
  5: { title: "HIDE IN PLAIN SIGHT", message: "Dear Agent,\n\nSeek out a place where people gather but nobody stays long: a station, market, square, or café queue. This is where the stranger feels most confident, they may slip up.\n\nCapture one small detail that most people miss. The missing piece of our puzzle is hiding in plain sight.\n\n-Handler Grey" },
  6: { title: "URGENT - NEW LEAD.", message: "Dear Agent,\n\nWord is The Stranger left something behind: a note, a mark, a message meant for someone else to find. Check benches, doorways, noticeboards, the underside of things. Report back the moment you find anything — or nothing. Even nothing is information.\n\n-Handler Grey" },
  7: { title: "YOU HAVE ARRIVED AT THE BEGINNING.", message: "Dear Agent,\n\nThere was no Stranger to catch. Every clue, every photo, every street you noticed that you'd normally have walked straight past, that was the real objective. You weren't hunting someone. You were learning to see.\n\nYou passed, Agent. And somewhere, a new assignment is already being prepared.\n\n-The Stranger" },
};

function templateDaysForQuest(days: number) {
  if (days === 5) return [1, 2, 3, 5, 7];
  if (days === 6) return [1, 2, 3, 5, 6, 7];
  return [1, 2, 3, 4, 5, 6, 7];
}

function draftFromTemplate(templateDay: number): MissionDraft {
  return { templateDay, ...MISSION_TEMPLATES[templateDay] };
}

function AdventureComposer({ session, supabase, senderName, onCreated }: AdventureComposerProps) {
  const [recipientName, setRecipientName] = useState("");
  const [recipientUsername, setRecipientUsername] = useState("");
  const [title, setTitle] = useState("Operation: Wish You Were");
  const [timezone, setTimezone] = useState("Europe/London");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [days, setDays] = useState(5);
  const [coverImageFile, setCoverImageFile] = useState<File | null>(null);
  const [coverImagePreview, setCoverImagePreview] = useState<string | undefined>();
  const [drafts, setDrafts] = useState<MissionDraft[]>(() => templateDaysForQuest(5).map(draftFromTemplate));
  const [notice, setNotice] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  function changeDayCount(nextDays: number) {
    setDays(nextDays);
    setDrafts((current) => templateDaysForQuest(nextDays).map((templateDay) => current.find((draft) => draft.templateDay === templateDay) ?? draftFromTemplate(templateDay)));
  }

  function updateDraft(index: number, updates: Partial<MissionDraft>) {
    setDrafts((current) => current.map((draft, draftIndex) => draftIndex === index ? { ...draft, ...updates } : draft));
  }

  function handleCoverImageChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      setNotice("Please choose a mission cover image smaller than 6 MB.");
      return;
    }
    const reader = new FileReader();
    reader.addEventListener("load", () => setCoverImagePreview(String(reader.result)));
    reader.readAsDataURL(file);
    setCoverImageFile(file);
  }

  async function submitAdventure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!recipientUsername.trim()) {
      setNotice("Enter the recipient's username before sealing the mission.");
      return;
    }
    if (drafts.some((draft) => !draft.title.trim() || !draft.message.trim() || draft.message.length > MISSION_MESSAGE_LIMIT)) {
      setNotice(`Each mission day needs a title and a message of no more than ${MISSION_MESSAGE_LIMIT} characters.`);
      return;
    }
    setNotice("");
    setIsSaving(true);
    try {
      let coverImagePath = "";
      if (coverImageFile) {
        const safeName = coverImageFile.name.replace(/[^a-zA-Z0-9._-]/g, "-");
        coverImagePath = `${session.user.id}/${crypto.randomUUID()}-${safeName}`;
        const { error: uploadError } = await supabase.storage.from("postcard-images").upload(coverImagePath, coverImageFile, { cacheControl: "3600", upsert: false });
        if (uploadError) throw uploadError;
      }
      const { error } = await supabase.rpc("create_adventure_for_username", {
        p_recipient_username: recipientUsername.trim(),
        p_recipient_name: recipientName.trim(),
        p_title: title.trim(),
        p_destination_timezone: timezone.trim(),
        p_start_date: startDate,
        p_cover_image_path: coverImagePath,
        p_cards: drafts.map(({ title: cardTitle, message: cardMessage }) => ({ title: cardTitle, message: cardMessage })),
      });
      if (error) throw error;
      await onCreated();
    } catch (error) {
      setNotice(`Could not seal the mission: ${readableError(error, "an unexpected error occurred.")}`);
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="adventure-layout" aria-labelledby="adventure-heading">
      <div className="adventure-intro">
        <p className="eyebrow">Mission briefing</p>
        <h1 id="adventure-heading">Create a quest</h1>
        <p>Build a private sequence of daily postcards for one trip. Every card unlocks at 9:00am in the destination time zone, in the order you set.</p>
        <div className="mission-note"><span aria-hidden="true">⌁</span><p><strong>Your briefing is ready.</strong> Every daily card starts with an editable mission update. Your agent will not suspect a thing. Probably.</p></div>
      </div>
      <form className="adventure-composer" onSubmit={submitAdventure}>
        <div className="composer-heading"><span className="step">01</span><div><h2>Mission brief</h2><p>From {senderName.trim() || session.user.email}</p></div></div>
        <div className="field-grid"><label>Recipient name<input value={recipientName} onChange={(event) => setRecipientName(event.target.value)} required maxLength={80} /></label><label>Recipient username<input value={recipientUsername} onChange={(event) => setRecipientUsername(event.target.value.toLowerCase())} required minLength={3} maxLength={24} pattern="[a-z0-9][a-z0-9_-]{2,23}" autoComplete="off" placeholder="e.g. alex-travels" /></label></div>
        <label>Mission folder title<input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={80} /></label>
        <label>Trip starts<input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} required /></label>
        <div className="field-grid"><label>Destination time zone<input value={timezone} onChange={(event) => setTimezone(event.target.value)} list="timezones" required /><datalist id="timezones"><option value="Europe/London" /><option value="Europe/Paris" /><option value="America/New_York" /><option value="America/Los_Angeles" /><option value="Asia/Tokyo" /><option value="Australia/Sydney" /></datalist></label><label>Trip length<select value={days} onChange={(event) => changeDayCount(Number(event.target.value))}>{[5, 6, 7].map((day) => <option key={day} value={day}>{day} days</option>)}</select></label></div>
        <label className="mission-cover-upload"><span>Mission cover image <em>(optional)</em></span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleCoverImageChange} />{coverImagePreview ? <img src={coverImagePreview} alt="Selected mission cover" /> : <small>Leave this blank to use the illustrated mission-card style for every day.</small>}</label>
        <div className="mission-editor"><div className="mission-editor-heading"><span className="step">02</span><div><h3>Daily mission cards</h3><p>These editable templates are selected to suit your quest length.</p></div></div>{drafts.map((draft, index) => <section className="mission-day-editor" key={draft.templateDay}><span className="day-number">Day {index + 1}</span><label>Card title<input value={draft.title} onChange={(event) => updateDraft(index, { title: event.target.value })} maxLength={70} required /></label><label>Mission message <span className="character-count">{draft.message.length}/{MISSION_MESSAGE_LIMIT}</span><textarea value={draft.message} onChange={(event) => updateDraft(index, { message: event.target.value.slice(0, MISSION_MESSAGE_LIMIT) })} rows={5} maxLength={MISSION_MESSAGE_LIMIT} required /></label></section>)}</div>
        <p className="field-hint">Day 1 unlocks at 09:00 on {startDate || "the start date"}; each following card unlocks at 09:00 on the next day in {timezone || "the destination time zone"}.</p>
        <button className="primary-button" disabled={isSaving} type="submit">{isSaving ? "Sealing quest…" : "Seal quest"} <span aria-hidden="true">→</span></button>
        {notice && <p className="notice" role="status">{notice}</p>}
      </form>
    </section>
  );
}
