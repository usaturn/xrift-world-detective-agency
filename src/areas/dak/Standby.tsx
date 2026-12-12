import { Container, Text } from '@react-three/uikit'
import { useDefaultFont } from '@xrift/world-components'

export function Standby() {
  const fontFamilies = useDefaultFont(['ja'])

  // uikit のクリップなし描画は SwiftShader で横縞が出るため、背景と文字を画面の境界でクリップする。
  return (
    <Container
      sizeX={12}
      sizeY={6.75}
      pixelSize={0.01}
      pointerEvents="none"
      fontFamilies={fontFamilies}
      overflow="hidden"
    >
      <Container
        width="100%"
        height="100%"
        backgroundColor="#060a11"
        flexDirection="column"
        justifyContent="center"
        alignItems="center"
        gap={20}
      >
        <Text color="#8cf2ff" fontSize={160}>DAK</Text>
        <Text color="#d0d8e2" fontFamily="ja" fontSize={44} textAlign="center">
          画面を押すと操作パネルが出ます
        </Text>
        <Text color="#d0d8e2" fontFamily="ja" fontSize={44} textAlign="center">
          URL ボタンで動画の URL を入れます
        </Text>
        <Text color="#d0d8e2" fontFamily="ja" fontSize={44} textAlign="center">
          止まっているときは再生ボタンを押します
        </Text>
      </Container>
    </Container>
  )
}
