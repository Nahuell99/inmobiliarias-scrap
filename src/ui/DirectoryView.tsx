import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FAMILIAS, SITUACIONES, type DirectorioPayload, type Situacion } from "../domain/directorio";
import { fetchDirectory } from "./api";
import { fold, formatDate } from "./format";

/** Cada inmobiliaria con su situación, la última lectura y el motivo de lo que falta. */
export default function DirectoryView() {
  const [datos, setDatos] = useState<DirectorioPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [situacion, setSituacion] = useState<Situacion | "">("");
  const [busqueda, setBusqueda] = useState("");

  useEffect(() => {
    fetchDirectory()
      .then(setDatos)
      .catch((causa: unknown) => setError(causa instanceof Error ? causa.message : "No se pudo cargar"));
  }, []);

  if (!datos) return <main className="pagina">{error ?? "Cargando el directorio…"}</main>;

  const cuantas = (valor: Situacion) => datos.fuentes.filter((fuente) => fuente.situacion === valor).length;
  const visibles = datos.fuentes.filter(
    (fuente) =>
      (!situacion || fuente.situacion === situacion) &&
      fold(`${fuente.nombre} ${fuente.motivo} ${fuente.observaciones ?? ""}`).includes(fold(busqueda)),
  );

  return (
    <main className="pagina">
      <h2>Inmobiliarias</h2>
      <div className="directorio-filtros">
        <label>
          Buscar
          <input type="search" value={busqueda} onChange={(event) => setBusqueda(event.target.value)} placeholder="Nombre u observación" />
        </label>
        <label>
          Situación
          <select value={situacion} onChange={(event) => setSituacion(event.target.value as Situacion | "")}>
            <option value="">Todas ({datos.fuentes.length})</option>
            {(Object.entries(SITUACIONES) as [Situacion, string][]).map(([valor, nombre]) => (
              <option key={valor} value={valor}>
                {nombre} ({cuantas(valor)})
              </option>
            ))}
          </select>
        </label>
      </div>

      <table className="directorio">
        <thead>
          <tr>
            <th scope="col">Inmobiliaria</th>
            <th scope="col">Situación</th>
            <th scope="col">Sistema</th>
            <th scope="col">Casas</th>
            <th scope="col">Última corrida</th>
            <th scope="col">Observaciones</th>
          </tr>
        </thead>
        <tbody>
          {visibles.map((fuente) => (
            <tr key={fuente.id}>
              <td>
                <strong>{fuente.nombre}</strong>
                <p className="sub">
                  {fuente.partido} ·{" "}
                  {fuente.web ? (
                    <a href={fuente.web} target="_blank" rel="noreferrer">Web</a>
                  ) : "Sin web"}
                  {fuente.instagramUrl ? (
                    <>
                      {" · "}
                      <a href={fuente.instagramUrl} target="_blank" rel="noreferrer">{fuente.instagram ?? "Red social"}</a>
                    </>
                  ) : null}
                  {fuente.telefono ? ` · ${fuente.telefono}` : ""}
                </p>
              </td>
              <td data-label="Situación">
                <span className={`situacion ${fuente.situacion}`}>{SITUACIONES[fuente.situacion]}</span>
                <p className="sub">{fuente.motivo}</p>
              </td>
              <td data-label="Sistema">{FAMILIAS[fuente.familia] ?? fuente.familia}</td>
              <td data-label="Casas">
                {fuente.casas > 0 ? (
                  <Link to={`/?partido=todos&inmobiliaria=${encodeURIComponent(fuente.nombre)}`}>{fuente.casas}</Link>
                ) : 0}
              </td>
              <td data-label="Última corrida">{fuente.ultimaCorrida ? formatDate(fuente.ultimaCorrida) : "Nunca"}</td>
              <td data-label="Observaciones">{fuente.observaciones ?? "Sin observaciones"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {visibles.length === 0 ? <p>Ninguna inmobiliaria coincide con esta búsqueda.</p> : null}

      <p className="muted">
        Lo que el código no puede leer solo se resuelve en <Link to="/novedades#cola">Novedades</Link>.
      </p>
    </main>
  );
}
