import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { paresUtiles } from "./filters";
import { moneyOrMissing, numberOrMissing, textOrMissing } from "./format";
import type { CatalogPayload, CatalogProperty, Decidir } from "./types";

const DATOS: [string, (casa: CatalogProperty) => string][] = [
  ["Zona", (casa) => textOrMissing(casa.zona)],
  ["Tipo", (casa) => textOrMissing(casa.tipo)],
  ["Precio", (casa) => moneyOrMissing(casa.precio)],
  ["Ambientes", (casa) => numberOrMissing(casa.ambientes)],
  ["Cubiertos", (casa) => numberOrMissing(casa.m2Cubiertos, " m²")],
  ["Terreno", (casa) => numberOrMissing(casa.m2Terreno, " m²")],
  ["Inmobiliaria", (casa) => textOrMissing(casa.inmobiliaria)],
  ["Resultado", (casa) => textOrMissing(casa.resultado)],
];

/** Casas que pueden ser la misma. Lo dudoso no se une sin que alguien lo confirme acá. */
export default function DuplicatesView({ catalog, onDecide }: { catalog: CatalogPayload; onDecide: Decidir }) {
  const [enCurso, setEnCurso] = useState<string | null>(null);
  const casas = useMemo(() => new Map(catalog.properties.map((casa) => [casa.id, casa])), [catalog]);
  const grupos = useMemo(() => {
    const porGrupo = new Map<string, CatalogProperty[]>();
    for (const casa of catalog.properties) {
      if (!casa.duplicateGroupId) continue;
      porGrupo.set(casa.duplicateGroupId, [...(porGrupo.get(casa.duplicateGroupId) ?? []), casa]);
    }
    return [...porGrupo.values()];
  }, [catalog]);

  const [conTodas, setConTodas] = useState(false);
  const utiles = useMemo(() => paresUtiles(catalog), [catalog]);
  const otras = catalog.dudosas.length - utiles.length;

  const decidir = async (a: number, b: number, decision: "misma" | "distinta" | null) => {
    setEnCurso(`${a}-${b}`);
    await onDecide(a, b, decision);
    setEnCurso(null);
  };

  return (
    <main className="pagina">
      <h2>Casas que pueden ser la misma</h2>
      <p className="muted">
        {catalog.dudosas.length === 0
          ? "No quedan pares para revisar."
          : `Quedan ${utiles.length} pares con alguna casa que todavía puede servirte, primero los más parecidos. Unirlas no borra nada: cada casa conserva sus notas y sus avisos, y se puede deshacer.`}
      </p>
      {otras > 0 ? (
        <label className="check">
          <input type="checkbox" checked={conTodas} onChange={(event) => setConTodas(event.target.checked)} />
          Mostrar también los {otras} pares de casas que no cumplen o están fuera de presupuesto
        </label>
      ) : null}
      <ul className="pares">
        {(conTodas ? catalog.dudosas : utiles).map(({ a, b, aFavor, enContra }) => {
          const [una, otra] = [casas.get(a), casas.get(b)];
          if (!una || !otra) return null;
          const ocupado = enCurso !== null;
          return (
            <li key={`${a}-${b}`} className="par">
              <table>
                <thead>
                  <tr>
                    <td />
                    {[una, otra].map((casa) => (
                      <th key={casa.id} scope="col">
                        <Link to={`/?id=${casa.id}`}>{textOrMissing(casa.direccion)}</Link>
                        <span className="muted"> · Ficha {casa.id}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {DATOS.map(([nombre, leer]) => {
                    const [x, y] = [leer(una), leer(otra)];
                    return (
                      <tr key={nombre} className={x === y ? "igual" : undefined}>
                        <th scope="row">{nombre}</th>
                        <td>{x}</td>
                        <td>{y}</td>
                      </tr>
                    );
                  })}
                  <tr>
                    <th scope="row">Aviso</th>
                    {[una, otra].map((casa) => (
                      <td key={casa.id}>
                        <AvisoPrincipal casa={casa} />
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
              <p className="muted">
                {aFavor.length > 0 ? `Coincide: ${aFavor.join(", ").toLowerCase()}. ` : ""}
                {enContra.length > 0 ? `En contra: ${enContra.join(", ").toLowerCase()}.` : ""}
              </p>
              <div className="actions">
                <button type="button" disabled={ocupado} onClick={() => void decidir(a, b, "misma")}>
                  Es la misma casa
                </button>
                <button type="button" disabled={ocupado} onClick={() => void decidir(a, b, "distinta")}>
                  Son distintas
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <h3>Casas ya unidas</h3>
      {grupos.length === 0 ? <p className="muted">Todavía no hay grupos.</p> : null}
      <ul className="listings">
        {grupos.map((grupo) => (
          <li key={grupo[0].duplicateGroupId}>
            {grupo.map((casa, i) => (
              <span key={casa.id}>
                {i > 0 ? " y " : ""}
                <Link to={`/?id=${casa.id}`}>{textOrMissing(casa.direccion)}</Link> ({casa.id})
              </span>
            ))}
          </li>
        ))}
      </ul>

      {catalog.resueltos.length > 0 ? (
        <>
          <h3>Lo que ya decidiste</h3>
          <ul className="listings">
            {catalog.resueltos.map(({ a, b, decision }) => (
              <li key={`${a}-${b}`}>
                {textOrMissing(casas.get(a)?.direccion)} ({a}) y {textOrMissing(casas.get(b)?.direccion)} ({b}):{" "}
                {decision === "misma" ? "es la misma" : "son distintas"}{" "}
                <button type="button" className="chico" disabled={enCurso !== null} onClick={() => void decidir(a, b, null)}>
                  Deshacer
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </main>
  );
}

function AvisoPrincipal({ casa }: { casa: CatalogProperty }) {
  const url = casa.urlAviso;
  if (!url) return <>Sin URL de aviso</>;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      {casa.publicada === false ? "Abrir (ya no publicado)" : "Abrir aviso"}
    </a>
  );
}
