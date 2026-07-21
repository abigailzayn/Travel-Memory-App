"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";

type MapPostcard = {
  id: string;
  title: string;
  location: string;
  image?: string;
  targetLatitude?: number;
  targetLongitude?: number;
};

type MemoryMapProps = {
  postcards: MapPostcard[];
  onSelectPostcard: (id: string) => void;
};

export default function MemoryMap({ postcards, onSelectPostcard }: MemoryMapProps) {
  const elementRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;

    const map = L.map(element, { scrollWheelZoom: false, zoomControl: true });
    const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(map);
    const bounds: L.LatLngTuple[] = [];

    postcards.forEach((postcard) => {
      if (postcard.targetLatitude == null || postcard.targetLongitude == null) return;
      const position: L.LatLngTuple = [postcard.targetLatitude, postcard.targetLongitude];
      bounds.push(position);
      const marker = L.marker(position, {
        icon: L.divIcon({
          className: "memory-map-pin",
          html: "<span>✦</span>",
          iconSize: [34, 34],
          iconAnchor: [17, 34],
          popupAnchor: [0, -30],
        }),
      }).addTo(map);

      const popup = document.createElement("button");
      popup.type = "button";
      popup.className = "memory-map-popup";
      const title = document.createElement("strong");
      title.textContent = postcard.title;
      const location = document.createElement("span");
      location.textContent = postcard.location;
      if (postcard.image) {
        const thumbnail = document.createElement("img");
        thumbnail.src = postcard.image;
        thumbnail.alt = "";
        thumbnail.className = "memory-map-thumbnail";
        popup.append(thumbnail);
      }
      popup.append(title, location);
      popup.addEventListener("click", () => onSelectPostcard(postcard.id));
      marker.bindPopup(popup);
    });

    if (bounds.length === 1) map.setView(bounds[0], 11);
    if (bounds.length > 1) map.fitBounds(bounds, { padding: [42, 42], maxZoom: 11 });

    return () => {
      tiles.remove();
      map.remove();
    };
  }, [onSelectPostcard, postcards]);

  return <div ref={elementRef} className="memory-map" aria-label="Map of unlocked postcard locations" />;
}
