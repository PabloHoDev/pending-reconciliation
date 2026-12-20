-- RN-12, a segunda camada do catálogo de estágios: o CHECK da 0015 aceita todo estágio do catálogo, inclusive os do
-- arquivo, que o motor grava (RN-06). A aplicação (`orv_web`, ou um login membro dele) não pode:
--   * mudar o estágio de um protocolo fora do acompanhamento: no arquivo o estágio é o do motor, e na devolução a
--     pendência já saiu da CRP (RN-07 só lê o acompanhamento);
--   * gravar um estágio que só o motor escreve (`ESTAGIOS_DO_MOTOR` em `@orvalia/db`; o `papeis.test.ts` confere que
--     a lista daqui é a mesma).
-- O dono do banco e os outros papéis passam direto: quem decide o estágio do arquivo é o motor.
CREATE FUNCTION "crp"."conferir_estagio_da_equipe"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  da_aplicacao boolean := current_user = 'orv_web' OR (
    pg_has_role(current_user, 'orv_web', 'MEMBER')
    AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
  );
BEGIN
  IF NOT da_aplicacao THEN
    RETURN NEW;
  END IF;
  IF NEW.estagio_hub IS NOT DISTINCT FROM OLD.estagio_hub
     AND NEW.estagio_central IS NOT DISTINCT FROM OLD.estagio_central THEN
    RETURN NEW;
  END IF;
  IF OLD.destino <> 'acompanhamento' THEN
    RAISE EXCEPTION 'RN-12: o estágio do protocolo % só muda no acompanhamento (está em %)', OLD.protocolo, OLD.destino
      USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.estagio_hub IS DISTINCT FROM OLD.estagio_hub
        AND NEW.estagio_hub IN ('ESTORNO AO PARCEIRO', 'DOSSIÊ ENVIADO'))
     OR (NEW.estagio_central IS DISTINCT FROM OLD.estagio_central
        AND NEW.estagio_central IN ('FINALIZADO')) THEN
    RAISE EXCEPTION 'RN-12: o estágio do arquivo é gravado só pelo motor (protocolo %)', OLD.protocolo
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "protocolos_estagio_da_equipe"
  BEFORE UPDATE OF "estagio_hub", "estagio_central" ON "crp"."protocolos"
  FOR EACH ROW EXECUTE FUNCTION "crp"."conferir_estagio_da_equipe"();
