import { CabecalhoDaTela } from "@/components/cabecalho-da-tela";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function Inicio() {
  return (
    <>
      <CabecalhoDaTela
        titulo="Orvalia · Conciliação CRP"
        descricao="Motor de conciliação diária de repasses pendentes da Orvalia Distribuição, uma empresa fictícia. Tudo roda com dados sintéticos."
      />
      <Card className="max-w-prose">
        <CardHeader>
          <CardTitle>Em construção</CardTitle>
          <CardDescription>
            As telas chegam ao longo da Etapa 6 do roteiro. As que ainda não existem aparecem
            esmaecidas na navegação.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          O roteiro de 3 minutos para explorar o processo entra nesta tela junto com o painel e as
          personas.
        </CardContent>
      </Card>
    </>
  );
}
