const token = process.env.NEXTOFFY_SESSION_TOKEN;
if (!token) throw new Error("A NextOffy account session is required");

const response = await fetch("https://nextoffy.com/graphql", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  },
  body: JSON.stringify({
    query: "query Account { me { id displayName } }",
  }),
});
if (!response.ok) throw new Error(`HTTP ${response.status}`);
const result = await response.json();
if (result.errors?.length || !result.data?.me) {
  throw new Error("The account query did not succeed");
}
console.log(result.data.me);
