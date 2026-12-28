import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  fuentesConProblemas,
  type ActualizacionesPayload,
  type ActualizacionGuardada,
  type CasaDelResumen,
  type ResumenActualizacion,
} from "../domain/actualizacion";
import { fetchUpdates } from "./api";
import { formatDate, formatNumber, moneyOrMissing, textOrMissing } from "./format";
import { QueueList } from "./QueueList";

const hora = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit" });

/** Qué cambió con la última actualización, las anteriores y lo que espera ayuda. */
export default function NewsView({ onCatalogo }: { onCatalogo: () => Promise<void> }) {
  const [datos, setDatos] = useState<ActualizacionesPayload | null>(null);
  const [elegida, setElegida] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { hash } = useLocation();

  useEffect(() => {
    fetchUpdates()
      .then(setDatos)
      .catch((causa: unknown) => setError(causa instanceof Error ? causa.message : "No se pudo cargar"));
  }, []);
  useEffect(() => {
    if (datos && hash === "#cola") document.getElementById("cola")?.scrollIntoView();
  }, [datos, hash]);

  if (!datos) return <main className="pagina">{error ?? "Cargando las novedades…"}</main>;
  const terminadas = datos.actualizaciones.filter(tieneResumen);
  const actual = terminadas.find(({ id }) => id === elegida) ?? terminadas[0];

  return (
    <main className="pagina">
      {datos.enCurso ? <p className="honest">Hay un proceso trabajando ahora: {datos.enCurso}.</p> : null}
      {actual ? (
        <Resumen resumen={actual.resumen} esUltima={actual === terminadas[0]} />
      ) : (
        <>
          <h2>Novedades</h2>
          <p>
            Todavía no corriste ninguna actualización. Se corre desde la terminal con <code>npm run update:lanus</code>.
          </p>
        </>
      )}

      {datos.actualizaciones.length > 1 ? (
        <>
          <h3>Actualizaciones anteriores</h3>
          <table className="corridas">
            <thead>
              <tr>
                <th scope="col">Fecha</th>
                <th scope="col">Partidos</th>
                <th scope="col">Altas</th>
                <th scope="col">Precios</th>
                <th scope="col">Bajas</th>
                <th scope="col">Con problemas</th>
              </tr>
            </thead>
            <tbody>
              {datos.actualizaciones.map(({ id, inicio, resumen }) => (
                <tr key={id}>
                  <td>
                    {resumen ? (
                      <button type="button" className="chico" aria-pressed={id === actual?.id} onClick={() => setElegida(id)}>
                        {cuando(inicio)}
                      </button>
                    ) : (
                      cuando(inicio)
                    )}
                  </td>
                  {resumen ? (
                    <>
                      <td>{resumen.mercados.join(", ")}</td>
                      <td>{formatNumber(resumen.altas.total)}</td>
                      <td>{formatNumber(resumen.precios.total)}</td>
                      <td>{formatNumber(resumen.bajas.total)}</td>
                      <td>{fuentesConProblemas(resumen).length}</td>
                    </>
                  ) : (
                    <td colSpan={5} className="muted">
                      {datos.enCurso === "actualización" && id === datos.actualizaciones[0].id ? "En curso" : "Se cortó antes de terminar"}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      <QueueList onCatalogo={onCatalogo} />
    </main>
  );
}

function tieneResumen(fila: ActualizacionGuardada): fila is ActualizacionGuardada & { resumen: ResumenActualizacion } {
  return fila.resumen !== null;
}

function cuando(iso: string): string {
  return `${formatDate(iso)} ${hora.format(new Date(iso))}`;
}

function Resumen({ resumen, esUltima }: { resumen: ResumenActualizacion; esUltima: boolean }) {
  const { altas, precios, bajas, volvieron, repetidas, cola, fuentes, mapa } = resumen;
  const problemas = fuentesConProblemas(resumen);
  const minutos = Math.max(1, Math.round((Date.parse(resumen.fin) - Date.parse(resumen.inicio)) / 60_000));
  const porPartido = Object.entries(altas.porPartido).map(([partido, cantidad]) => `${cantidad} en ${partido}`);
  return (
    <>
      <h2>{esUltima ? "Qué cambió en la última actualización" : `Qué cambió el ${cuando(resumen.inicio)}`}</h2>
      <p className="muted">
        {cuando(resumen.inicio)}, {minutos} min. {resumen.mercados.join(" y ")}. {fuentes.length - problemas.length} de {fuentes.length} fuentes leídas
        {resumen.interrumpida ? ". Se cortó a mano: puede faltar una parte" : ""}
        {mapa ? `. En el mapa: ${mapa.ubicadas} ubicadas por dirección y ${mapa.porZona} por zona` : ""}.
      </p>
      <dl className="cifras">
        <Cifra nombre="Casas nuevas" valor={altas.total} nota={`${altas.prometedoras} pueden servir`} />
        <Cifra nombre="Cambios de precio" valor={precios.total} nota={`${precios.bajaron} bajaron`} />
        <Cifra nombre="Ya no publicadas" valor={bajas.total} nota={volvieron > 0 ? `${volvieron} volvieron` : undefined} />
        <Cifra nombre="Fuentes con problemas" valor={problemas.length} />
        <Cifra
          nombre="Repetidas para revisar"
          valor={repetidas.total}
          nota={<Link to="/duplicados">{repetidas.nuevas} nuevas</Link>}
        />
        <Cifra nombre="En la cola" valor={cola.total} nota={`${cola.nuevas} nuevas`} />
      </dl>

      <div className="columnas">
        <Lista titulo="Casas nuevas" total={altas.total} casas={altas.lista} vacio="Ninguna casa nueva.">
          {porPartido.length > 1 ? <p className="muted">{porPartido.join(", ")}.</p> : null}
        </Lista>
        <Lista titulo="Cambios de precio" total={precios.total} casas={precios.lista} vacio="Ningún precio cambió." />
        <Lista titulo="Ya no publicadas" total={bajas.total} casas={bajas.lista} vacio="Ninguna se dio de baja." />
        {problemas.length > 0 ? (
          <section>
            <h3>Fuentes con problemas</h3>
            <ul className="listings">
              {problemas.map(({ id, nombre, motivo }) => (
                <li key={id}>
                  <strong>{nombre}</strong>
                  <p className="sub">{motivo ?? "La lectura quedó incompleta"}</p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}

function Cifra({ nombre, valor, nota }: { nombre: string; valor: number; nota?: ReactNode }) {
  return (
    <div>
      <dt>{nombre}</dt>
      <dd>
        {formatNumber(valor)}
        {nota ? <p className="sub">{nota}</p> : null}
      </dd>
    </div>
  );
}

const VISIBLES = 8;

function Lista({
  titulo, total, casas, vacio, children,
}: {
  titulo: string;
  total: number;
  casas: (CasaDelResumen & { antes?: number })[];
  vacio: string;
  children?: ReactNode;
}) {
  const [todas, setTodas] = useState(false);
  const visibles = todas ? casas : casas.slice(0, VISIBLES);
  return (
    <section>
      <h3>{titulo}</h3>
      {children}
      {casas.length === 0 ? <p className="muted">{vacio}</p> : null}
      <ul className="listings">
        {visibles.map((casa) => (
          <li key={casa.id}>
            {casa.marcada ? "★ " : ""}
            <Link to={`/?partido=todos&id=${casa.id}`}>{textOrMissing(casa.direccion)}</Link>
            <p className="sub">
              {textOrMissing(casa.zona)} ·{" "}
              {casa.antes ? `${moneyOrMissing(casa.antes)} → ${moneyOrMissing(casa.precio)}` : moneyOrMissing(casa.precio)} ·{" "}
              {textOrMissing(casa.resultado)}
            </p>
          </li>
        ))}
      </ul>
      {casas.length > VISIBLES && !todas ? (
        <button type="button" className="chico" onClick={() => setTodas(true)}>
          Ver {casas.length === total ? `las ${total}` : `las ${casas.length} primeras de ${total}`}
        </button>
      ) : null}
    </section>
  );
}
