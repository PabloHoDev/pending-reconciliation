import { describe, expect, it } from "vitest";
import {
  DESTINOS,
  ESTAGIO_DEVOLVIDO,
  ESTAGIOS,
  ESTAGIOS_DAS_EQUIPES,
  ESTAGIOS_DO_ARQUIVO,
  ESTAGIOS_DO_MOTOR,
  estagiosQueAEquipeRegistra,
} from "./schema/dominio.ts";

describe("RN-12: catálogo de estágios", () => {
  it("RN-12: no acompanhamento, cada equipe registra o próprio catálogo, com o DEVOLVIDO da RN-07", () => {
    for (const equipe of ["hub", "central"] as const) {
      expect(estagiosQueAEquipeRegistra(equipe, "acompanhamento")).toEqual(
        ESTAGIOS_DAS_EQUIPES[equipe],
      );
      expect(ESTAGIOS_DAS_EQUIPES[equipe]).toContain(ESTAGIO_DEVOLVIDO);
    }
  });

  it("RN-12: fora do acompanhamento, a equipe não muda o estágio", () => {
    for (const destino of DESTINOS.filter((d) => d !== "acompanhamento")) {
      expect(estagiosQueAEquipeRegistra("hub", destino)).toEqual([]);
      expect(estagiosQueAEquipeRegistra("central", destino)).toEqual([]);
    }
  });

  it("RN-12: os estágios do arquivo (RN-06) são só do motor e não estão no catálogo das equipes", () => {
    const doMotor = [...ESTAGIOS_DO_MOTOR.hub, ...ESTAGIOS_DO_MOTOR.central];
    expect([...doMotor].sort()).toEqual(Object.values(ESTAGIOS_DO_ARQUIVO).sort());
    for (const equipe of ["hub", "central"] as const) {
      for (const estagio of ESTAGIOS_DO_MOTOR[equipe]) {
        expect(ESTAGIOS_DAS_EQUIPES[equipe]).not.toContain(estagio);
      }
      expect(ESTAGIOS[equipe]).toEqual([
        ...ESTAGIOS_DAS_EQUIPES[equipe],
        ...ESTAGIOS_DO_MOTOR[equipe],
      ]);
      expect(new Set(ESTAGIOS[equipe]).size).toBe(ESTAGIOS[equipe].length);
    }
  });
});
