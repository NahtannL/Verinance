import Auth from "../../components/Auth";
export const metadata = { title: "Sign in" };
export default function Page() {
  return <Auth register={false} />;
}
