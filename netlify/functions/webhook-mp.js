const { MercadoPagoConfig, Payment } = require("mercadopago");
const { createClient } = require("@supabase/supabase-js");

exports.handler = async (event) => {
  try {
    const body = JSON.parse(event.body || "{}");

    if (!body.data?.id && !body.id) {
      return {
        statusCode: 200,
        body: JSON.stringify({ ok: true }),
      };
    }

    const client = new MercadoPagoConfig({
      accessToken: process.env.MP_ACCESS_TOKEN,
    });

    const payment = new Payment(client);

    const pagamento = await payment.get({
      id: body.data?.id || body.id,
    });

    console.log("PAGAMENTO STATUS:", pagamento.status);

    if (pagamento.status !== "approved") {
      return {
        statusCode: 200,
        body: JSON.stringify({ ok: true }),
      };
    }

    const supabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY
    );

    const pedidoId = pagamento.external_reference;

    if (!pedidoId) {
      console.error("external_reference ausente no pagamento", pagamento.id);
      return {
        statusCode: 200,
        body: JSON.stringify({ ok: true }),
      };
    }

    const { error } = await supabase
      .from("pedidos")
      .update({ status: "pago" })
      .eq("id", pedidoId);

    if (error) {
      console.error("Erro ao atualizar pedido:", error.message);
      return {
        statusCode: 500,
        body: JSON.stringify({ error: error.message }),
      };
    }

    console.log("Pedido marcado como pago:", pedidoId);

    return {
      statusCode: 200,
      body: JSON.stringify({ ok: true }),
    };
  } catch (err) {
    console.error("Erro no webhook:", err);

    return {
      statusCode: 500,
      body: JSON.stringify({ error: err.message }),
    };
  }
};
