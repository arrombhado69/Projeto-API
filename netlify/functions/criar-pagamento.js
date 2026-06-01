const { MercadoPagoConfig, Preference } = require("mercadopago");

exports.handler = async (event) => {
  try {
    const dados = JSON.parse(event.body);

    const client = new MercadoPagoConfig({
      accessToken: process.env.MP_ACCESS_TOKEN,
    });

    const preference = new Preference(client);

    const proto = event.headers["x-forwarded-proto"] || "https";
    const host =
      event.headers["x-forwarded-host"] || event.headers["host"] || "";
    const siteUrl =
      process.env.SITE_URL || (host ? `${proto}://${host}` : "");

    if (!siteUrl) {
      throw new Error(
        "URL do site não configurada. Defina a variável SITE_URL no Netlify."
      );
    }

    const resposta = await preference.create({
      body: {
        items: dados.itens.map((item) => ({
          id: String(item.id),
          title: item.nome,
          quantity: Number(item.quantidade),
          unit_price: Number(item.preco),
          currency_id: "BRL",
        })),

        external_reference: String(dados.pedido_id),

        notification_url: `${siteUrl}/.netlify/functions/webhook-mp`,

        back_urls: {
          success: siteUrl,
          failure: siteUrl,
          pending: siteUrl,
        },

        auto_return: "approved",
      },
    });

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: resposta.init_point,
      }),
    };
  } catch (erro) {
    console.error("ERRO MP:", erro);

    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        erro: erro.message,
      }),
    };
  }
};
