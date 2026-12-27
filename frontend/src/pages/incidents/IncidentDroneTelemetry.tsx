
import type { DeviceInfo } from '@cockpit/protocol';
import type { DeviceData } from '../../store/telemetry.store';

interface IncidentDroneTelemetryProps {
  devices: DeviceInfo[];
  data: Record<string, DeviceData>;
}

function format(value: number | undefined, unit: string, digits = 1): string {
  return value === undefined || Number.isNaN(value)
    ? '—'
    : `${value.toFixed(digits)} ${unit}`;
}

export function IncidentDroneTelemetry({
  devices,
  data,
}: IncidentDroneTelemetryProps) {
  const drones = devices.filter((device) => device.type === 'drone');

  return (
    <section className="workspace-panel">
      <h2>Live Drone Telemetry</h2>

      {drones.length === 0 ? (
        <p className="workspace-muted">No drones available.</p>
      ) : (
        <div className="incident-drone-grid">
          {drones.map((drone) => {
            const telemetry = data[drone.id];
            const position = telemetry?.global_position;
            const battery = telemetry?.battery?.percent;
            const status =
              telemetry?.flight_status?.flight_status ?? 'unknown';

            return (
              <article className="incident-drone-card" key={drone.id}>
                <div className="incident-drone-heading">
                  <strong>{drone.name}</strong>
                  <span className={`pill pill-${status}`}>{status}</span>
                </div>

                <div className="incident-drone-battery">
                  <span>Battery</span>
                  <strong>{format(battery, '%', 0)}</strong>
                </div>

                <div className="incident-drone-metrics">
                  <div>
                    <span>Altitude</span>
                    <strong>
                      {format(position?.position.height, 'm')}
                    </strong>
                  </div>
                  <div>
                    <span>Horizontal speed</span>
                    <strong>
                      {format(position?.speed.horizontal, 'm/s')}
                    </strong>
                  </div>
                  <div>
                    <span>Vertical speed</span>
                    <strong>
                      {format(position?.speed.vertical, 'm/s')}
                    </strong>
                  </div>
                  <div>
                    <span>Heading</span>
                    <strong>
                      {format(telemetry?.attitude?.yaw, '°', 0)}
                    </strong>
                  </div>
                  <div>
                    <span>Latitude</span>
                    <strong>
                      {format(position?.position.latitude, '', 5)}
                    </strong>
                  </div>
                  <div>
                    <span>Longitude</span>
                    <strong>
                      {format(position?.position.longitude, '', 5)}
                    </strong>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
