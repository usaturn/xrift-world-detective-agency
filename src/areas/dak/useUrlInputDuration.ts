import { useTextInputContext } from '@xrift/world-components'
import type { TextInputContextValue, TextInputRequest } from '@xrift/world-components'
import { useEffect, useMemo, useState } from 'react'
import type { RefObject } from 'react'
import type { Object3D } from 'three'
import { findVideoTextures } from './videoTextures'

// VideoPlayer 0.66.1 は URL を入れるたびに長さを 0 に戻し、子の取り付け時と loadedmetadata のときだけ長さを受け取る。
// 同じ要素が見え続けるか、隠れていた要素が再び見えると、長さが 0 のままでシークできない。
// URL の入力を反映した後に、見えている要素の長さを渡し直す。
export function useUrlInputDuration(target: RefObject<Object3D | null>): TextInputContextValue {
  const outer = useTextInputContext()
  const [inputs, setInputs] = useState(0)

  const textInput = useMemo(() => ({
    ...outer,
    requestTextInput(request: TextInputRequest) {
      outer.requestTextInput({
        ...request,
        onSubmit(value) {
          request.onSubmit(value)
          setInputs((count) => count + 1)
        },
      })
    },
  }), [outer])

  // 親の effect は VideoPlayer の子の effect の後に走る。
  useEffect(() => {
    if (inputs === 0 || !target.current) return

    const video = findVideoTextures(target.current, true)[0]?.image
    if (video instanceof HTMLVideoElement && video.readyState >= video.HAVE_METADATA) {
      video.dispatchEvent(new Event('loadedmetadata'))
    }
  }, [inputs, target])

  return textInput
}
