import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ESTADOS_COLA,
  leerRespuesta,
  pedidoDeAyuda,
  type AccionCola,
  type ResultadoCasa,
  type ResultadoFuente,
} from "../domain/cola";
import type { DirectorioPayload, PendienteIA } from "../domain/directorio";
import { fetchDirectory, moveQueue } from "./api";
import { formatDate, moneyOrMissing, textOrMissing } from "./format";

type Mover = (accion: AccionCola, resultado?: unknown) => Promise<void>;

/** Lo que el código no pudo leer solo. Nada entra al catálogo sin que alguien lo acepte acá. */
export function QueueList({ onCatalogo }: { onCatalogo: () => Promise<void> }) {
  const [datos, setDatos] = useState<DirectorioPayload | null>(null);
  const [error, setError] = useState<{ id: number | null; texto: string } | null>(null);
  const [ocupada, setOcupada] = useState(false);

  useEffect(() => {
    fetchDirectory()
      .then(setDatos)
      .catch((causa: unknown) => setError({ id: null, texto: causa instanceof Error ? causa.message : "No se pudo cargar" }));
  }, []);

  const mover = async (id: number, accion: AccionCola, resultado?: unknown) => {
    setOcupada(true);
    setError(null);
    try {
      setDatos(await moveQueue(id, accion, resultado));
      if (accion === "aceptar") await onCatalogo();
    } catch (causa: unknown) {
      setError({ id, texto: causa instanceof Error ? causa.message : "No se pudo guardar" });
    }
    setOcupada(false);
  };

  const abiertas = datos?.cola.filter(({ estado }) => estado !== "aceptada" && estado !== "descartada") ?? [];
  const resueltas = datos?.cola.filter(({ estado }) => estado === "aceptada" || estado === "descartada") ?? [];
  const fila = (entrada: PendienteIA) => (
    <Entrada
      key={`${entrada.id}-${entrada.estado}`}
      entrada={entrada}
      ocupada={ocupada}
      error={error?.id === entrada.id ? error.texto : null}
      mover={(accion, resultado) => mover(entrada.id, accion, resultado)}
    />
  );

  return (
    <section id="cola">
      <h3>Para resolver con ayuda{datos ? ` (${abiertas.length})` : ""}</h3>
      <p className="muted">
        Lo que el código no puede leer solo, primero lo más urgente. Tomá una, copiá el pedido en un chat con IA o resolvela a mano, y pegá la respuesta.
      </p>
      {error?.id === null ? <p className="error">{error.texto}</p> : null}
      <ul className="cola">{abiertas.map(fila)}</ul>
      {resueltas.length > 0 ? (
        <details>
          <summary>Ya resueltas ({resueltas.length})</summary>
          <ul className="cola">{resueltas.map(fila)}</ul>
        </details>
      ) : null}
    </section>
  );
}

function Entrada({ entrada, ocupada, error, mover }: { entrada: PendienteIA; ocupada: boolean; error: string | null; mover: Mover }) {
  const { estado, casaId } = entrada;
  const boton = (accion: AccionCola, texto: string, principal = false) => (
    <button type="button" className={principal ? "principal" : undefined} disabled={ocupada} onClick={() => void mover(accion)}>
      {texto}
    </button>
  );
  return (
    <li>
      {casaId ? <Link to={`/?partido=todos&id=${casaId}`}>Ficha {casaId}</Link> : <strong>{entrada.fuente}</strong>}
      {estado === "pendiente" ? null : <span className="situacion al_dia"> · {ESTADOS_COLA[estado]}</span>}
      <p className="sub">
        {entrada.motivo}
        {entrada.url ? (
          <>
            {" · "}
            <a href={entrada.url} target="_blank" rel="noreferrer">Abrir</a>
          </>
        ) : null}
        {entrada.quien && entrada.actualizada && (estado === "aceptada" || estado === "descartada") ? ` · ${entrada.quien}, ${formatDate(entrada.actualizada)}` : ""}
      </p>
      {estado === "en_curso" ? <Cargar entrada={entrada} ocupada={ocupada} mover={mover} /> : null}
      {estado === "propuesta" ? <Propuesta entrada={entrada} /> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="actions">
        {estado === "pendiente" ? boton("tomar", "Resolver") : null}
        {estado === "en_curso" ? boton("soltar", "Dejar para después") : null}
        {estado === "propuesta" ? boton("aceptar", "Aceptar y guardar", true) : null}
        {estado === "propuesta" ? boton("rechazar", "Rechazar") : null}
        {estado === "en_curso" ? boton("descartar", "No tiene solución") : null}
        {estado === "aceptada" || estado === "descartada" ? boton("reabrir", "Reabrir") : null}
      </div>
    </li>
  );
}

function Cargar({ entrada, ocupada, mover }: { entrada: PendienteIA; ocupada: boolean; mover: Mover }) {
  const [respuesta, setRespuesta] = useState("");
  const [direccion, setDireccion] = useState("");
  const [problema, setProblema] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const pedido = pedidoDeAyuda(entrada);

  const cargar = () => {
    setProblema(null);
    if (entrada.casaId !== null && direccion.trim()) return void mover("cargar", { direccion: direccion.trim(), nota: "Cargada a mano" });
    try {
      void mover("cargar", leerRespuesta(respuesta));
    } catch (causa) {
      setProblema((causa as Error).message);
    }
  };
  return (
    <div className="paso">
      <details>
        <summary>Pedido para la IA</summary>
        <pre className="descripcion">{pedido}</pre>
      </details>
      <div>
        <button
          type="button"
          onClick={() => void navigator.clipboard.writeText(pedido).then(() => setCopiado(true), () => setProblema("No se pudo copiar. Abrí el pedido y copialo a mano."))}
        >
          {copiado ? "Copiado" : "Copiar el pedido"}
        </button>
      </div>
      {entrada.casaId !== null ? (
        <label>
          Dirección, si ya la sabés
          <input value={direccion} onChange={(event) => setDireccion(event.target.value)} placeholder="Calle 1234" />
        </label>
      ) : null}
      <label>
        Respuesta de la IA
        <textarea rows={5} value={respuesta} onChange={(event) => setRespuesta(event.target.value)} placeholder="Pegá acá el JSON" />
      </label>
      {problema ? <p className="error" role="alert">{problema}</p> : null}
      <div>
        <button type="button" className="principal" disabled={ocupada || !(respuesta.trim() || direccion.trim())} onClick={cargar}>
          Revisar antes de guardar
        </button>
      </div>
    </div>
  );
}

/** Lo que va a entrar, para compararlo con la fuente antes de aceptarlo. */
function Propuesta({ entrada }: { entrada: PendienteIA }) {
  if (entrada.casaId !== null) {
    const { direccion, zona, nota } = entrada.resultado as ResultadoCasa;
    return (
      <div className="paso">
        <p>Dirección: <strong>{direccion}</strong>{zona ? `, ${zona}` : ""}</p>
        {nota ? <p className="sub">{nota}</p> : null}
      </div>
    );
  }
  const { avisos = [], nota, web, completo } = entrada.resultado as ResultadoFuente;
  return (
    <div className="paso">
      {nota ? <p>Nota: {nota}</p> : null}
      {web ? <p>Web: <a href={web} target="_blank" rel="noreferrer">{web}</a></p> : null}
      <p>
        {avisos.length === 0 ? "No trae avisos." : `Avisos: ${avisos.length}.`}
        {completo ? " Son todos los que publica: los cargados antes que no estén se dan de baja." : ""}
      </p>
      <ul className="listings">
        {avisos.map((aviso) => (
          <li key={aviso.url}>
            <a href={aviso.url} target="_blank" rel="noreferrer">{textOrMissing(aviso.direccion)}</a>
            <p className="sub">
              {aviso.tipo} · {textOrMissing(aviso.zona)} · {moneyOrMissing(aviso.precioUsd)}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
