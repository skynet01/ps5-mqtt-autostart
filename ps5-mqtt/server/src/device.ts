export interface Playstation {
  id: string
  name: string
  transitioning: boolean
  address: {
    address: string
    port: number
  }
  extras?: Record<string, string>
  systemVersion: string
  type: "PS4" | "PS5"
}
