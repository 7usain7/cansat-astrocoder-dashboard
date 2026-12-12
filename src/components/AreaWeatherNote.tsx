import { stationArchiveUrl, stationDistanceKm, type AreaObservation } from '../adapters/areaWeather';

export function AreaWeatherNote({ observation, bahrainBay = false }: { observation: AreaObservation; bahrainBay?: boolean }) {
  const time = observation.observedAt.slice(0, 16).replace('T', ' ');
  return (
    <p className="area-weather-note">
      <strong>Area weather at recording start</strong>{' · '}
      {observation.temperatureC.toFixed(1)} °C · {observation.relativeHumidityPct.toFixed(2)}% RH
      <br />
      Bahrain International Airport (OBBI){bahrainBay ? ', the weather source for the simulated Bahrain Bay drop.' : `, ${stationDistanceKm} km from the Ras Sanad reference point.`}
      {' '}Observed {time} UTC.{' '}
      <a href={stationArchiveUrl(Date.parse(observation.observedAt))} target="_blank" rel="noreferrer">Station report (Iowa Environmental Mesonet)</a>
    </p>
  );
}
