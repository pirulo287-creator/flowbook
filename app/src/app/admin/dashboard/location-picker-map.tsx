'use client';

import { useMemo } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, TileLayer, useMapEvents } from 'react-leaflet';

export interface Coordinates {
  latitude: number;
  longitude: number;
}

interface LocationPickerMapProps {
  initialLocation: Coordinates | null;
  onLocationChange: (location: Coordinates) => void;
}

const DEFAULT_LOCATION: Coordinates = { latitude: 10.4806, longitude: -66.9036 };

function MapClickHandler({ onLocationChange }: Pick<LocationPickerMapProps, 'onLocationChange'>) {
  useMapEvents({
    click(event) {
      onLocationChange({
        latitude: event.latlng.lat,
        longitude: event.latlng.lng,
      });
    },
  });
  return null;
}

export default function LocationPickerMap({
  initialLocation,
  onLocationChange,
}: LocationPickerMapProps) {
  const markerIcon = useMemo(
    () =>
      L.divIcon({
        className: 'location-picker-marker',
        html: '<span></span>',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      }),
    []
  );
  const center = initialLocation ?? DEFAULT_LOCATION;

  return (
    <MapContainer
      center={[center.latitude, center.longitude]}
      zoom={initialLocation ? 17 : 12}
      className="h-full w-full"
      scrollWheelZoom
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <MapClickHandler onLocationChange={onLocationChange} />
      {initialLocation && (
        <Marker
          position={[initialLocation.latitude, initialLocation.longitude]}
          icon={markerIcon}
          draggable
          eventHandlers={{
            dragend(event) {
              const { lat, lng } = event.target.getLatLng();
              onLocationChange({ latitude: lat, longitude: lng });
            },
          }}
        />
      )}
    </MapContainer>
  );
}
